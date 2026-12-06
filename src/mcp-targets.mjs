import { clean, parents, textOf } from './observe.mjs';

export const refOf = node => node.mcpRef ?? 'n' + node.backend;
export const targetName = value => clean(value).replace(/[\s:*]+$/, '').toLowerCase();

export function roleOf({ node, kind, controlKind }) {
  if (node.attrs.role) return node.attrs.role;
  if (kind !== 'control') return kind === 'button' ? 'button' : kind;
  if (controlKind === 'dropdown') return 'combobox';
  if (controlKind === 'choice') return node.attrs.type === 'radio' ? 'radio' : 'option';
  if (controlKind === 'toggle') return 'checkbox';
  if (['text', 'textarea', 'password'].includes(controlKind)) return 'textbox';
  return controlKind;
}

function signature(node, field, document) {
  const attrs = node.attrs;
  const role = roleOf({ node, kind: field ? 'control' : 'link', controlKind: field?.kind });
  const name = targetName(field?.attribute || field?.stable || attrs['aria-label'] || textOf(node));
  const link = role === 'link' ? attrs.href : undefined;
  return { document, role, name, group: targetName(field?.group), tag: node.tag,
    scope: JSON.stringify([document, role, name, link]), key: document + ':' + node.backend };
}

function position(node) {
  return [...parents(node)].reverse().filter(part => part.parent && part.type === 1).map(part => {
    const siblings = part.parent.children;
    return part.tag + ':' + siblings.filter(item => item.tag === part.tag && item.index < part.index).length;
  }).join('/');
}

function groups(rows) {
  const result = new Map();
  for (const row of rows) {
    if (!row.name) continue;
    if (!result.has(row.scope)) result.set(row.scope, []);
    result.get(row.scope).push(row);
  }
  return result;
}

export function trackTargets(session) {
  const state = session.mcpTargets ??= {
    current: new Map(), byRef: new Map(), byId: new Map(), nextRef: 1_000_000_000, nextId: 0,
  };
  const roots = new Map();
  for (const node of session.observed.nodes) {
    if (node.type === 9) roots.set(node.frame, node.backend);
  }
  const fields = new Map(session.controls.map(field => [field.node, field]));
  const rows = session.observed.nodes.filter(node => node.visible &&
    (fields.has(node) || node.tag === 'a' && node.attrs.href)).map(node => {
      const field = fields.get(node);
      const document = JSON.stringify([node.frame, roots.get(node.frame), node.documentURL]);
      return { ...signature(node, field, document), node, field };
    });
  const prior = groups(state.current.values());
  const current = groups(rows);
  const matched = new Set();
  for (const row of rows) {
    const raw = 'n' + row.node.backend;
    const direct = state.current.get(row.key) ?? state.byRef.get(raw);
    // A reused keyed DOM node can change what it represents. Explicit role and name constrain the match.
    if (direct?.key === row.key && !matched.has(direct) && (!direct.name || !row.name || direct.scope === row.scope || row.field?.expanded)) {
      row.previous = direct;
      matched.add(direct);
    }
  }
  for (const row of rows) {
    if (row.previous || !row.name) continue;
    const before = prior.get(row.scope) ?? [];
    const after = current.get(row.scope);
    if (before.length !== after.length) continue;
    const candidates = before.filter(old => !matched.has(old) && old.tag === row.tag && old.group === row.group);
    const candidate = candidates.length === 1 && before.length === 1 ? candidates[0] :
      candidates.find(old => old.position === position(row.node));
    if (candidate) {
      row.previous = candidate;
      matched.add(candidate);
    }
  }
  for (const field of session.controls) state.nextId = Math.max(state.nextId, field.id);
  for (const row of rows) {
    const { node, field, previous } = row;
    const raw = 'n' + node.backend;
    row.ref = previous?.ref ?? (state.byRef.has(raw) ? 'n' + state.nextRef++ : raw);
    if (field) {
      row.id = previous?.id ?? (state.byId.has(field.id) ? ++state.nextId : field.id);
      field.id = row.id;
    }
    row.rebound = Boolean(previous && (previous.rebound || previous.key !== row.key));
    row.position = position(node);
    node.mcpRef = row.ref;
    node.mcpId = row.id;
    node.mcpRebound = row.rebound;
    delete row.previous;
    state.byRef.set(row.ref, row);
    if (row.id !== undefined) state.byId.set(row.id, row);
  }
  state.current = new Map(rows.map(row => [row.key, row]));
  // Retain the identity of old targets for hints, without keeping a history of page snapshots.
  const live = new Set(rows.map(row => row.ref));
  for (const [ref, row] of state.byRef) {
    if (!live.has(ref) && row.node) {
      const { node, field, ...identity } = row;
      state.byRef.set(ref, identity);
      if (row.id !== undefined) state.byId.set(row.id, identity);
    }
  }
}

export function targetHint(ref, entry) {
  const nearby = clean(entry.nearby || entry.group).slice(0, 54);
  return ref + (entry.node.mcpId ? ' (id ' + entry.node.mcpId + ')' : '') + ' ' + roleOf(entry) + ' ' +
    clean(entry.label ?? entry.text).slice(0, 58) + (nearby ? ' near ' + nearby : '');
}

export function labelError(view, matches, label) {
  if (matches.length) {
    const shown = matches.slice(0, 6).map(([ref, entry]) => targetHint(ref, entry)).join(' | ');
    return Error('Ambiguous label. Use a ref: ' + shown + (matches.length > 6 ? ' | more: hopper_see with focus ' + label : ''));
  }
  const query = targetName(label);
  const related = [...view.entries].filter(([, entry]) => targetName(entry.label ?? entry.text).includes(query));
  const hint = related.slice(0, 3).map(([ref, entry]) => targetHint(ref, entry)).join(' | ');
  return Error('No action matches "' + label + '". ' + (hint ? 'Inspect these refs: ' + hint : 'Use hopper_see with focus or full detail.'));
}

export function unavailable(view, past, ref, id) {
  const prior = ref ? past?.byRef.get(ref) : past?.byId.get(id);
  const candidates = [...view.entries].filter(([, entry]) => ['control', 'button', 'link'].includes(entry.kind))
    .map(([key, entry]) => {
      const name = targetName(entry.label ?? entry.text);
      const similar = prior?.name && (name.includes(prior.name) || prior.name.includes(name));
      return { key, entry, score: (similar ? 4 : 0) + (roleOf(entry) === prior?.role ? 2 : 0) +
        (targetName(entry.group) === prior?.group ? 1 : 0) };
    }).sort((a, b) => b.score - a.score).slice(0, 3);
  const hints = candidates.map(({ key, entry }) => targetHint(key, entry)).join(' | ');
  return Error('Target ' + (ref ?? id) + ' is unavailable. ' + (hints ? 'Try a current ref: ' + hints : 'Use hopper_see for the current page.'));
}
