import { DesktopView, compact, intersection, renderRows } from './view.mjs';
import { desktopOps } from './source.mjs';

function fit(region, width, height) {
  return { x: region.x, y: region.y, width: Math.min(width, region.width), height: Math.min(height, region.height) };
}

export class DesktopSession {
  constructor(source, { mode = 'tree', ground } = {}) {
    this.source = source;
    this.mode = mode;
    this.ground = ground;
    this.view = new DesktopView();
    this.points = new Map();
    this.pending = Promise.resolve();
  }

  call(method, args) {
    const result = this.pending.then(() => this[method](args));
    this.pending = result.catch(() => {});
    return result;
  }

  async see({ focus, since } = {}) {
    if (this.mode === 'screen') return this.screenshot();
    const raw = this.view.compile(await this.source.observe());
    if (this.window !== raw.window || this.revision !== raw.revision) this.points.clear();
    const { window, revision, title, app, source, bounds, regions } = raw;
    let rows = [...raw.rows, ...this.points.values()];
    if (focus) rows = rows.filter(row => compact(row.label + ' ' + (row.value ?? '')).toLowerCase().includes(focus.toLowerCase()));
    const view = renderRows(rows);
    const previous = this.lastView;
    if (!focus) this.lastView = { window, revision, rows };
    this.window = window;
    this.revision = revision;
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
    const raw = this.view.compile(await this.source.observe());
    if (raw.window !== window) throw Error('Refresh the desktop view.');
    if (this.window !== raw.window || this.revision !== raw.revision) this.points.clear();
    this.window = raw.window;
    this.revision = raw.revision;
    const query = compact(label).toLowerCase();
    const native = raw.rows.filter(row => compact(row.label).toLowerCase() === query && row.actions.includes('click'));
    if (!at && native.length === 1) return { window, id: native[0].id, source: raw.source };
    if (this.mode !== 'hybrid') throw Error('No unique accessibility match.');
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
    const raw = this.view.compile(await this.source.observe());
    if (raw.window !== window) throw Error('Refresh the desktop view.');
    const row = raw.rows.find(item => item.id === id);
    const knownRevision = this.window === window && raw.revision === this.revision;
    const vision = knownRevision && this.points.get(id);
    if (id !== undefined && !row && !vision) throw Error('This control is no longer visible.');
    if (row && !row.actions.includes(op)) throw Error('Choose a typed action listed for this control.');
    if (vision && op !== 'click') throw Error('Use click for a grounded control.');
    const at = vision?.at ?? args.at;
    if (at && (this.mode !== 'hybrid' || op !== 'click' || row)) throw Error('Choose one numbered control or point.');
    const target = expect?.id === undefined ? undefined : raw.rows.find(item => item.id === expect.id);
    if (expect?.id !== undefined && !target) throw Error('The expected control is no longer visible.');
    return this.source.act({ ...args, window, op, at, token: row?.token,
      ...(expect && { expect: { ...expect, id: undefined, token: target?.token } }) });
  }

  close() { return this.source.close(); }
}

export function desktopReply({ image, mimeType, ...data }) {
  return { content: [{ type: 'text', text: JSON.stringify(data) },
    ...(image ? [{ type: 'image', data: image, mimeType: mimeType ?? 'image/png' }] : [])] };
}
