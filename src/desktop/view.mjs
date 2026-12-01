const wrappers = new Set(['group', 'pane', 'panel', 'section', 'window', 'dialog', 'scrollpane', 'toolbar', 'menubar']);
const decoration = new Set(['separator', 'image', 'decoration', 'titlebar']);
const textRoles = new Set(['text', 'label', 'status', 'heading', 'document', 'paragraph']);
const MAX_ROWS = 160;
export const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function intersection(a, b) {
  if (!a || !b) return;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  if (width > 0 && height > 0) return { x, y, width, height };
}

export class DesktopView {
  constructor() {
    this.ids = new Map();
    this.window = undefined;
    this.controls = new Map();
  }

  id(key) {
    if (!this.ids.has(key)) this.ids.set(key, this.ids.size + 1);
    return this.ids.get(key);
  }

  compile(raw) {
    if (!raw.window) throw Error('Open a window launched by Hopper.');
    if (raw.window !== this.window) {
      this.ids.clear();
      this.controls.clear();
      this.window = raw.window;
    }
    const candidates = [];
    const groups = new Map();
    const visit = (nodes, ancestry, group) => {
      for (const node of nodes) {
        const { role, token, automationId, states = [], children = [] } = node;
        if (node.hidden || node.offscreen || node.password || decoration.has(role)) continue;
        const name = compact(node.name);
        const relevantBounds = raw.bounds && node.bounds ? intersection(raw.bounds, node.bounds) : node.bounds;
        if (raw.bounds && node.bounds && !relevantBounds && role !== 'window') continue;
        const actions = node.disabled ? [] : (node.actions ?? []);
        const label = node.label || name;
        const identity = [automationId ?? '', role, role === 'window' ? '' : label];
        const wrapper = wrappers.has(role) && actions.length === 0;
        const path = wrapper && !automationId && !label ? ancestry : [...ancestry, identity];
        const semanticKey = JSON.stringify(path);
        const value = node.value;
        const hasValue = value !== undefined && value !== '';
        const opaque = node.opaque || ['canvas', 'custom'].includes(role) && !children.length;
        if (!wrapper && (actions.length || opaque || textRoles.has(role) && (label || hasValue))) {
          const region = relevantBounds && (opaque || !label && actions.length && !['edit', 'textarea'].includes(role));
          const row = { role, label, value, states, actions, token, bounds: relevantBounds, group, region };
          if (!groups.has(semanticKey)) groups.set(semanticKey, []);
          groups.get(semanticKey).push(row);
          candidates.push(row);
        }
        visit(children, path, wrapper && label && role !== 'window' ? label : group);
      }
    };
    visit(raw.tree, [], '');
    const rows = [];
    const regions = [];
    for (const [key, group] of groups) this.assignIds(key, group);
    for (const { id, region, ...row } of candidates) {
      if (id === undefined) continue;
      rows.push({ ...row, id });
      if (region) regions.push({ id, bounds: row.bounds });
      if (rows.length === MAX_ROWS) break;
    }
    return { ...raw, rows, regions };
  }

  assignIds(key, rows) {
    const previous = this.controls.get(key) ?? [];
    const used = new Set();
    const assign = (row, slot) => {
      row.id = slot.id;
      used.add(slot.id);
    };
    for (const row of rows) {
      const slot = row.token == null ? undefined : previous.find(item => item.token === row.token);
      if (slot && !used.has(slot.id)) assign(row, slot);
    }
    // Duplicate labels can survive replacement only when their locations identify them.
    const position = row => row.bounds && JSON.stringify(row.bounds);
    for (const row of rows) {
      if (row.id !== undefined) continue;
      const box = position(row);
      const matches = box && previous.filter(slot => !used.has(slot.id) && position(slot) === box);
      if (matches?.length === 1 && rows.filter(item => position(item) === box).length === 1) assign(row, matches[0]);
      else if (rows.length === 1 && previous.length === 1 && row.label) assign(row, previous[0]);
      else if (rows.length === 1 || row.token != null) row.id = this.id(JSON.stringify(['control', this.ids.size]));
    }
    this.controls.set(key, rows.filter(row => row.id !== undefined).map(({ id, token, bounds }) => ({ id, token, bounds })));
  }

}

export function renderRows(rows) {
  return rows.map(({ id, role, label, value, states, actions, group }) =>
    [id, role, label || (actions?.length ? '(unlabeled)' : ''), value === undefined || value === '' || value === label ? '' : '= ' + JSON.stringify(String(value).slice(0, 360)),
      states?.length ? '[' + states.join(' ') + ']' : '', actions?.length ? '(' + actions.join(', ') + ')' : '',
      group ? 'in ' + group : ''].filter(Boolean).join(' ')).join('\n');
}
