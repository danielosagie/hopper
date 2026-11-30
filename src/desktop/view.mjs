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
  }

  id(key) {
    if (!this.ids.has(key)) this.ids.set(key, this.ids.size + 1);
    return this.ids.get(key);
  }

  compile(raw) {
    if (!raw.window) throw Error('Open a window launched by Hopper.');
    if (raw.window !== this.window) {
      this.ids.clear();
      this.window = raw.window;
    }
    const candidates = [];
    const occurrences = new Map();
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
          occurrences.set(semanticKey, (occurrences.get(semanticKey) ?? 0) + 1);
          const region = relevantBounds && (opaque || !label && actions.length && !['edit', 'textarea'].includes(role));
          candidates.push({ role, label, value, states, actions, token, bounds: relevantBounds, group, semanticKey, region });
        }
        visit(children, path, wrapper && label && role !== 'window' ? label : group);
      }
    };
    visit(raw.tree, [], '');
    const rows = [];
    const regions = [];
    for (const { semanticKey, region, ...row } of candidates) {
      const duplicate = occurrences.get(semanticKey) > 1;
      if (duplicate && row.token == null) continue;
      const id = this.id(duplicate ? JSON.stringify([semanticKey, row.token]) : semanticKey);
      rows.push({ ...row, id });
      if (region) regions.push({ id, bounds: row.bounds });
      if (rows.length === MAX_ROWS) break;
    }
    return { ...raw, rows, regions };
  }
}

export function renderRows(rows) {
  return rows.map(({ id, role, label, value, states, actions, group }) =>
    [id, role, label, value === undefined || value === '' || value === label ? '' : '= ' + JSON.stringify(String(value).slice(0, 360)),
      states?.length ? '[' + states.join(' ') + ']' : '', actions?.length ? '(' + actions.join(', ') + ')' : '',
      group ? 'in ' + group : ''].filter(Boolean).join(' ')).join('\n');
}
