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
  const kind = field ? 'control' : node.tag === 'a' ? 'link' : 'button';
  const role = roleOf({ node, kind, controlKind: field?.kind });
  const name = targetName(field?.attribute || field?.stable || attrs['aria-label'] || textOf(node));
  const link = role === 'link' ? attrs.href : undefined;
  const scope = [...parents(node.parent)].find(part => part.attrs['aria-label'] || part.tag === 'fieldset');
  const context = scope?.attrs['aria-label'] || field?.group;
  return { document, role, name, context, group: targetName(context), tag: node.tag,
    scope: JSON.stringify([document, role, name, link]), key: document + ':' + node.backend };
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
    (fields.has(node) || node.tag === 'a' && node.attrs.href || node.tag === 'button' ||
      ['button', 'tab', 'menuitem'].includes(node.attrs.role))).map(node => {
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
    const candidates = before.filter(old => old.tag === row.tag && old.group === row.group);
    const peers = after.filter(next => next.tag === row.tag && next.group === row.group);
    const candidate = candidates.length === 1 && peers.length === 1 && !matched.has(candidates[0]) ? candidates[0] : undefined;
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
    node.mcpRef = row.ref;
    node.mcpId = row.id;
    node.mcpRebound = row.rebound;
    node.mcpGroup = row.context;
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
  for (const [ref, row] of state.byRef) {
    if (state.byRef.size <= Math.max(live.size, 4096)) break;
    if (!live.has(ref)) {
      state.byRef.delete(ref);
      state.byId.delete(row.id);
    }
  }
}

export function targetHint(ref, entry) {
  const nearby = clean(entry.node.mcpGroup || entry.group || entry.nearby).slice(0, 54);
  return ref + ' ' + roleOf(entry) + ' ' +
    clean(entry.label ?? entry.text).slice(0, 58) + (nearby ? ' near ' + nearby : '');
}

export const snapshotCall = (program, sessionId) => program ? 'return await see("full")' :
  'hopper_snapshot(' + JSON.stringify({ sessionId, detail: 'full', reset: true }) + ')';

export function actionCall(action, ref, program, sessionId) {
  const { id, label, sessionId: previousSession, ...args } = action;
  return program ? 'await page.act(' + JSON.stringify({ ...args, ref }) + ')' :
    'hopper_act(' + JSON.stringify({ sessionId, ...args, ref }) + ')';
}

export function targetProblem(message, candidates, next) {
  return Object.assign(Error(message + (next ? ' Next call: ' + next + '.' : '') +
    (candidates.length ? ' Candidates: ' + candidates.map(candidate => candidate.hint).join(' | ') : '')),
  { saw: { candidates, next } });
}

export function actionCandidates(entries, action, program, sessionId, limit = 6) {
  return entries.slice(0, limit).map(([ref, entry]) => ({ ref, id: entry.node.mcpId, hint: targetHint(ref, entry),
    call: action && actionCall(action, ref, program, sessionId) }));
}

const locatorBuilders = {
  css: 'locator', frame: 'frameLocator', role: 'getByRole', label: 'getByLabel', text: 'getByText',
  placeholder: 'getByPlaceholder', ref: 'getByRef', nth: 'nth', testId: 'getByTestId',
};
const locatorValue = value => typeof value?.contains === 'string' ?
  'new RegExp(' + JSON.stringify(value.contains) + ', ' + JSON.stringify(value.flags ?? '') + ')' : JSON.stringify(value);
const byRef = ref => 'page.getByRef(' + JSON.stringify(ref) + ')';

function locatorExpression(spec) {
  return 'page' + spec.map(({ by, value, name, exact, has, hasNot, hasText, hasNotText }) => {
    if (by === 'filter') {
      const options = [has && 'has: ' + locatorExpression(has), hasNot && 'hasNot: ' + locatorExpression(hasNot),
        hasText !== undefined && 'hasText: ' + locatorValue(hasText),
        hasNotText !== undefined && 'hasNotText: ' + locatorValue(hasNotText)].filter(Boolean);
      return '.filter({' + options.join(', ') + '})';
    }
    const options = [name !== undefined && 'name: ' + locatorValue(name),
      exact !== undefined && 'exact: ' + JSON.stringify(exact)].filter(Boolean);
    return '.' + locatorBuilders[by] + '(' + locatorValue(value) + (options.length ? ', {' + options.join(', ') + '}' : '') + ')';
  }).join('');
}

export function locatorCall(ref, method, arg) {
  if (method === 'dragTo') {
    const source = byRef(arg?.sourceRef ?? ref);
    const to = arg?.sourceRef ? byRef(ref) : arg?.to?.length ? locatorExpression(arg.to) : undefined;
    if (!to) return 'return await see("full")';
    const options = arg.placement === undefined ? '' : ', ' + JSON.stringify({ placement: arg.placement });
    return 'await ' + source + '.dragTo(' + to + options + ')';
  }
  return 'await ' + byRef(ref) + '.' + method + '(' + (arg == null ? '' : JSON.stringify(arg)) + ')';
}

export function labelError(view, matches, label, action, program = true, sessionId) {
  if (matches.length) {
    const candidates = actionCandidates(matches, action, program, sessionId).map(candidate => ({ ...candidate,
      call: candidate.call ?? 'return await read(' + JSON.stringify(candidate.ref) + ')' }));
    return targetProblem('Ambiguous label. Choose a candidate by its nearby text.', candidates, snapshotCall(program, sessionId));
  }
  const query = targetName(label);
  const related = [...view.entries].filter(([, entry]) => targetName(entry.label ?? entry.text).includes(query));
  const candidates = actionCandidates(related, action, program, sessionId, 3);
  return targetProblem('No action matches "' + label + '".', candidates, snapshotCall(program, sessionId));
}

export function unavailable(view, past, ref, id, locator) {
  const prior = ref ? past?.byRef.get(ref) : past?.byId.get(id);
  const candidates = [...view.entries].filter(([, entry]) => ['control', 'button', 'link'].includes(entry.kind))
    .map(([key, entry]) => {
      const name = targetName(entry.label ?? entry.text);
      const similar = prior?.name && (name.includes(prior.name) || prior.name.includes(name));
      return { key, entry, score: (similar ? 4 : 0) + (roleOf(entry) === prior?.role ? 2 : 0) +
        (targetName(entry.group) === prior?.group ? 1 : 0) };
    }).sort((a, b) => b.score - a.score).slice(0, 3);
  const hints = candidates.map(({ key, entry }) => ({ ref: key, id: entry.node.mcpId, hint: targetHint(key, entry) }));
  if (locator?.action) {
    const { action, program, sessionId } = locator;
    for (const hint of hints) hint.call = actionCall(action, hint.ref, program, sessionId);
    return targetProblem('Target ' + (ref ?? id) + ' is unavailable.', hints, snapshotCall(program, sessionId));
  }
  const { method = 'read', arg } = locator ?? {};
  const next = hints.length ? method === 'read' ? 'return await read(' + JSON.stringify(hints[0].ref) + ')' :
    locatorCall(hints[0].ref, method, arg) : 'return await see("full")';
  return Object.assign(Error('Target ' + (ref ?? id) + ' is unavailable. ' + (hints.length ?
    hints.map(candidate => candidate.hint).join(' | ') + '. ' : '') + 'Next call: ' + next), { saw: { candidates: hints, next } });
}
