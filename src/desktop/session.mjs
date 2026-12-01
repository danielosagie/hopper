import { DesktopView, compact, intersection, renderRows } from './view.mjs';
import { desktopOps } from './source.mjs';

function fit(region, width, height) {
  return { x: region.x, y: region.y, width: Math.min(width, region.width), height: Math.min(height, region.height) };
}

function recovery(message, recover, rows = []) {
  return Object.assign(Error(message), { recover, candidates: rows.map(({ id, role, label, actions, group }) => ({
    id, role, label, actions, ...(group && { group }),
  })) });
}

function retry(window, id, op) {
  const args = { window, id, op };
  if (op === 'fill') args.value = '<complete replacement text>';
  if (op === 'scroll') args.dy = 1;
  return { tool: 'hopper_act', arguments: args };
}

const refresh = { tool: 'hopper_see', arguments: {} };

export class DesktopSession {
  constructor(source, { mode = 'tree', ground } = {}) {
    this.source = source;
    this.mode = mode;
    this.ground = ground;
    this.view = new DesktopView();
    this.points = new Map();
    this.seen = new Map();
    this.pending = Promise.resolve();
  }

  call(method, args) {
    const result = this.pending.then(() => this[method](args));
    this.pending = result.catch(() => {});
    return result;
  }

  async observe() {
    const raw = this.view.compile(await this.source.observe());
    if (this.window !== raw.window) this.seen.clear();
    if (this.window !== raw.window || this.revision !== raw.revision) this.points.clear();
    this.window = raw.window;
    this.revision = raw.revision;
    return raw;
  }

  requireWindow(raw, window) {
    if (raw.window !== window) {
      const candidates = raw.rows.filter(row => row.actions.length).slice(0, 6);
      throw recovery(`The active window is ${raw.window} (${raw.title || raw.app || 'desktop'}). Refresh the view before acting.`, refresh, candidates);
    }
  }

  unavailable(raw, id) {
    const old = this.seen.get(id);
    const candidates = old && raw.rows.filter(row => row.role === old.role && row.label === old.label && row.actions.length);
    throw recovery(`Control ${id} is no longer visible. Read the current controls before acting.`, refresh, candidates || []);
  }

  async see({ focus, since } = {}) {
    if (this.mode === 'screen') return this.screenshot();
    const raw = await this.observe();
    const { window, revision, title, app, source, bounds, regions } = raw;
    let rows = [...raw.rows, ...this.points.values()];
    if (focus) rows = rows.filter(row => compact(row.label + ' ' + (row.value ?? '')).toLowerCase().includes(focus.toLowerCase()));
    const view = renderRows(rows);
    const previous = this.lastView;
    if (!focus) this.lastView = { window, revision, rows };
    for (const row of rows) this.seen.set(row.id, row);
    if (!focus && since !== undefined && previous?.window === window && previous.revision === since) {
      const before = new Map(previous.rows.map(row => [row.id, renderRows([row])]));
      const changed = rows.filter(row => before.get(row.id) !== renderRows([row]));
      const current = new Set(rows.map(row => row.id));
      return { window, revision, title, app, source, bounds, diff: renderRows(changed),
        removed: [...before.keys()].filter(id => !current.has(id)), regions };
    }
    return { window, revision, title, app, source, bounds, view, ...(this.mode === 'hybrid' && { regions }) };
  }

  async screenshot({ window, region } = {}) {
    if (this.mode === 'tree') throw Error('This session uses accessibility observations.');
    if (this.mode === 'hybrid' && !region) throw Error('Choose a crop from the compiled view.');
    return this.source.screenshot(window, region && (this.mode === 'hybrid' ? fit(region, 480, 360) : region));
  }

  async point({ window, label, id, region, at }) {
    const raw = await this.observe();
    this.requireWindow(raw, window);
    const query = compact(label).toLowerCase();
    const native = raw.rows.filter(row => row.actions.length &&
      (id === undefined ? compact(row.label).toLowerCase() === query : row.id === id));
    if (native.length === 1) {
      const [row] = native;
      return { window, id: row.id, source: raw.source, view: renderRows(native),
        recover: retry(window, row.id, row.actions[0]) };
    }
    if (native.length > 1) throw recovery('More than one native control matches. Use a numbered control from this list.', refresh, native);
    if (this.mode !== 'hybrid') throw recovery('No native control has that label. Read the numbered controls.', refresh);
    const box = intersection(raw.bounds, region ?? raw.regions.find(row => row.id === id)?.bounds);
    if (!box) throw Error('Choose a crop inside this window.');
    const crop = fit(box, 480, 360);
    if (!this.ground && !at) return this.source.screenshot(window, crop);
    const found = at ?? await (async () => {
      const shot = await this.source.screenshot(window, crop);
      if (shot.x !== crop.x || shot.y !== crop.y || shot.width !== crop.width || shot.height !== crop.height) {
        throw Error('The screenshot region moved.');
      }
      return this.ground({ target: label, image: Buffer.from(shot.image, 'base64'), width: shot.width, height: shot.height });
    })();
    if (!(found.x >= 0 && found.x < crop.width && found.y >= 0 && found.y < crop.height)) {
      throw Error('The grounded point is outside the crop.');
    }
    const key = JSON.stringify(['vision', query, crop]);
    const entry = { id: this.view.id(key), role: 'vision', label, actions: ['click'],
      at: { x: crop.x + Math.floor(found.x), y: crop.y + Math.floor(found.y) } };
    this.points.set(entry.id, entry);
    return { window, revision: raw.revision, id: entry.id, source: 'vision', view: renderRows([entry]) };
  }

  async act({ window, id, op, expect, ...args }) {
    if (!desktopOps.includes(op) || !window) throw Error('Provide a window and a desktop action.');
    if (this.mode === 'screen') {
      if (id !== undefined || !['click', 'type', 'press'].includes(op) || op === 'click' && !args.at) {
        throw Error('Use screenshot coordinates to click, type or press.');
      }
      return this.source.act({ ...args, window, op });
    }
    const raw = await this.observe();
    this.requireWindow(raw, window);
    const row = raw.rows.find(item => item.id === id);
    const vision = this.points.get(id);
    if (id !== undefined && !row && !vision) this.unavailable(raw, id);
    if (row && !row.actions.includes(op)) {
      const [preferred] = row.actions;
      const help = preferred === 'fill' ? ' Pass the complete desired text with line breaks.' : '';
      if (op === 'press' && args.key?.toLowerCase() === 'ctrl+s') {
        throw recovery('Save the open document by pressing Ctrl+S without a control ID.',
          { tool: 'hopper_act', arguments: { window, op: 'press', key: 'Ctrl+S' } }, [row]);
      }
      throw recovery(`Control ${id} ${row.label || row.role} offers ${row.actions.join(', ') || 'no action'}.${help}`,
        preferred ? retry(window, id, preferred) : refresh, [row]);
    }
    if (id === undefined && ['fill', 'set', 'check', 'choose', 'expand', 'collapse', 'scroll'].includes(op)) {
      const rows = raw.rows.filter(item => item.actions.includes(op));
      throw recovery(`Use a numbered control with ${op}.`, rows.length === 1 ? retry(window, rows[0].id, op) : refresh, rows.slice(0, 8));
    }
    if (vision && op !== 'click') throw Error('Use click for a grounded control.');
    const at = vision?.at ?? args.at;
    if (at && (this.mode !== 'hybrid' || op !== 'click' || row)) throw Error('Choose one numbered control or point.');
    const target = expect?.id === undefined ? undefined : raw.rows.find(item => item.id === expect.id);
    if (expect?.id !== undefined && !target) this.unavailable(raw, expect.id);
    try {
      return await this.source.act({ ...args, window, op, at, token: row?.token,
        ...(expect && { expect: { ...expect, id: undefined, token: target?.token } }) });
    } catch (error) {
      // The provider may have already dispatched input. The next call must read state.
      if (error.message === 'Focus the Hopper window before using input.') {
        const editors = raw.rows.filter(item => ['edit', 'textarea', 'document'].includes(item.role) &&
          item.actions.includes('fill'));
        if (editors.length === 1) {
          const edit = editors[0];
          throw recovery(`Window input needs focus. Control ${edit.id} ${edit.label || edit.role} can fill the complete replacement text. Save with Ctrl+S without an ID.`,
            retry(window, edit.id, 'fill'), editors);
        }
      }
      throw recovery(error.message, refresh, row ? [row] : []);
    }
  }

  close() { return this.source.close(); }
}

export function desktopReply({ image, mimeType, ...data }) {
  return { content: [{ type: 'text', text: JSON.stringify(data) },
    ...(image ? [{ type: 'image', data: image, mimeType: mimeType ?? 'image/png' }] : [])] };
}
