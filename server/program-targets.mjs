import { clean, parents, textOf } from '../src/observe.mjs';
import { observedPath } from './mcp-locator.mjs';

const heading = node => /^h[1-6]$/.test(node.tag) || node.attrs.role === 'heading';
const section = node => ['main', 'section', 'article', 'fieldset', 'form', 'nav', 'aside', 'dialog'].includes(node.tag) ||
  ['region', 'group', 'dialog', 'tabpanel'].includes(node.attrs.role);
const normalize = value => clean(value).normalize('NFKC').toLowerCase().replace(/[\s:*]+$/, '');
const clip = value => clean(value).slice(0, 180);
const refOf = node => node.mcpRef ?? 'n' + node.backend;
const usesVisibleText = role => role === 'LabelText' || role === 'generic';

function sectionName(node) {
  const title = node.children.find(child => child.visible && (heading(child) || child.tag === 'legend'));
  return node.attrs['aria-label'] || textOf(title);
}

export function describePageValueSource(list) {
  if (list.attrs.id) return { id: list.attrs.id };
  const path = observedPath(list);
  for (const ancestor of parents(list.parent)) {
    if (!section(ancestor)) continue;
    const name = normalize(clip(sectionName(ancestor)));
    if (name) return { path, section: name };
  }
  return { path };
}

function roleOf(node, entry) {
  const { tag, attrs } = node;
  if (attrs.role) return attrs.role.split(/\s+/)[0];
  if (heading(node)) return 'heading';
  if (tag === 'input') {
    if (['button', 'submit', 'reset', 'image'].includes(attrs.type)) return 'button';
    if (['checkbox', 'radio'].includes(attrs.type)) return attrs.type;
    if (attrs.list) return 'combobox';
    if (attrs.type === 'search') return 'searchbox';
    if (attrs.type === 'number') return 'spinbutton';
    return ['file', 'date', 'range', 'color'].includes(attrs.type) ? attrs.type : 'textbox';
  }
  if (tag === 'select') return 'multiple' in attrs ? 'listbox' : 'combobox';
  if (tag === 'textarea' || 'contenteditable' in attrs) return 'textbox';
  if (tag === 'summary') return 'button';
  return ['button', 'option', 'table', 'dialog'].includes(tag) ? tag :
    tag === 'a' && attrs.href ? 'link' : entry?.kind ?? tag;
}

function headingsNear(node) {
  const headings = [];
  const add = title => {
    const label = clip(title);
    if (label && !headings.includes(label)) headings.push(label);
  };
  for (const ancestor of parents(node)) {
    if (headings.length >= 4) break;
    if (section(ancestor)) {
      add(sectionName(ancestor));
    } else {
      const preceding = ancestor.parent?.children.findLast(sibling => sibling.index < ancestor.index &&
        sibling.visible && heading(sibling));
      add(textOf(preceding));
    }
  }
  return headings;
}

function fieldContext(node) {
  let branch = node;
  let depth = 0;
  for (const parent of parents(node.parent)) {
    if (++depth > 3 || section(parent)) break;
    const labels = parent.children.filter(child => child.visible && child.tag === 'label' && child.attrs.for);
    const [label] = labels;
    if (labels.length === 1) {
      const name = clip(textOf(label));
      const pending = [branch];
      while (name && pending.length) {
        const child = pending.pop();
        if (child.attrs.id === label.attrs.for) return { name, depth };
        pending.push(...child.children);
      }
    }
    branch = parent;
  }
}

function definitionTerm(node) {
  if (node.tag !== 'dd' || !node.parent) return '';
  const group = node.parent;
  if (group.tag !== 'dl' && !(group.tag === 'div' && group.parent?.tag === 'dl')) return '';
  const term = group.children.findLast(child => child.type === 1 && child.index < node.index &&
    child.tag !== 'dd' && !child.tag.startsWith('::'));
  return term?.tag === 'dt' && term.visible ? clip(textOf(term)) : '';
}

export function describeTarget(view, node) {
  const entry = view.entries.get(refOf(node));
  const { attrs, tag } = node;
  const role = roleOf(node, entry);
  const label = clip(entry?.label);
  const term = definitionTerm(node);
  const name = clip(node.programAccessibility?.name ?? (attrs['aria-label'] || label ||
    (['textbox', 'combobox', 'searchbox', 'spinbutton'].includes(role) ? attrs.placeholder :
      (!term && (entry?.text || textOf(node, 6))) || attrs.title)));
  const position = node.parent?.children.filter(child => child.type === 1 && child.tag === tag && child.index < node.index).length;
  const identity = Object.fromEntries(['id', 'name', 'type', 'data-testid', 'placeholder'].filter(key =>
    attrs[key] && (key !== 'id' || /^[a-z][\w-]*$/i.test(attrs.id) && !/^(?:mui-|radix-|headlessui-|react-select-|r\d+$)/i.test(attrs.id)))
    .map(key => [key, clip(attrs[key])]));
  const context = [];
  if ('aria-expanded' in attrs) context.push('expandable');
  if ('aria-sort' in attrs) context.push('sortable');
  if (attrs['aria-haspopup']) context.push('popup:' + attrs['aria-haspopup']);
  for (const ancestor of parents(node.parent)) {
    if (['th', 'legend', 'summary', 'dt', 'dd'].includes(ancestor.tag)) context.push(ancestor.tag);
    if (context.length >= 4) break;
  }
  const accessibleRole = node.programAccessibility?.role || role;
  // Labels can wrap their text in spans. For generic read panels, descendant
  // text can include the record value the program will read later.
  const visibleText = !name && !label && usesVisibleText(accessibleRole) &&
    clip(textOf(node, accessibleRole === 'LabelText' ? 5 : 1));
  const field = accessibleRole === 'generic' && fieldContext(node);
  return { role: accessibleRole, name, label, headings: headingsNear(node), position, tag, context,
    frame: node.frameSlot ?? '0:0', path: observedPath(node), identity,
    ...(visibleText && { visibleText }), ...(field && { field }), ...(term && { term }) };
}

function withVisibleText(target, query) {
  if (target.visibleText || target.name || target.label || !usesVisibleText(target.role)) return target;
  const locator = Array.isArray(query) ? query.at(-1) : undefined;
  const value = locator?.by === 'text' && locator.exact ? locator.value : query?.label;
  const visibleText = typeof value === 'string' && clip(value);
  return visibleText ? { ...target, visibleText } : target;
}

function similarity(left, right) {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const words = left.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const other = new Set(right.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const shared = [...new Set(words)].filter(word => other.has(word)).length;
  if (shared) return 2 * shared / (new Set(words).size + other.size);
  // A misspelling can retain character pairs even when no whole word survives.
  if (left.length < 4 || right.length < 4) return 0;
  const pairs = value => new Set(Array.from({ length: value.length - 1 }, (_, i) => value.slice(i, i + 2)));
  const before = pairs(left);
  const after = pairs(right);
  return [...before].filter(pair => after.has(pair)).length / Math.max(before.size, after.size);
}

function score(saved, candidate) {
  const name = similarity(normalize(saved.name), normalize(candidate.name));
  const label = similarity(normalize(saved.label), normalize(candidate.label));
  const visibleText = Math.max(
    similarity(normalize(saved.visibleText), normalize(candidate.visibleText || candidate.name || candidate.label)),
    similarity(normalize(saved.name || saved.label), normalize(candidate.visibleText)),
  );
  const nearby = saved.headings.filter(heading => candidate.headings.some(other => normalize(heading) === normalize(other))).length;
  const anchors = ['id', 'name', 'data-testid'].filter(key =>
    saved.identity[key] && saved.identity[key] === candidate.identity[key]).length;
  const samePath = Boolean(saved.path && candidate.path === saved.path);
  const position = saved.tag === candidate.tag && saved.position === candidate.position;
  const semantic = Math.max(name, label, visibleText);
  const sameContext = saved.context?.length && saved.context.join('|') === candidate.context.join('|');
  const sameTag = saved.tag === candidate.tag;
  const unnamed = !saved.name && !saved.label && !saved.visibleText && !candidate.name && !candidate.label;
  const sameField = saved.field && candidate.field?.depth === saved.field.depth &&
    normalize(saved.field.name) === normalize(candidate.field.name);
  const term = normalize(saved.term);
  const sameTerm = term && term === normalize(candidate.term);
  const supported = sameTerm || sameField && sameTag || semantic === 1 || anchors > 0 || semantic >= 0.45 && (nearby || samePath) ||
    sameTag && samePath && (unnamed || nearby && (sameContext || semantic >= 0.2));
  return { anchored: anchors > 0, supported: supported && (!saved.field || sameField || anchors > 0),
    termMatches: !term || sameTerm || anchors > 0,
    score: Math.round(semantic * 48) + anchors * 30 + (sameField || sameTerm ? 24 : 0) +
    Math.min(nearby, 2) * 9 + (samePath ? 8 : 0) + (position ? 3 : 0) +
    (sameContext ? 18 : 0) + (sameTag ? 3 : 0) };
}

export function replayTarget(view, saved, patch, frame, inScope, query) {
  saved = withVisibleText(saved, query);
  const withinScope = node => (frame ? node.frame === frame : (node.frameSlot ?? '0:0') === saved.frame) &&
    (!inScope || inScope(node));
  const rows = [...view.nodes].filter(([ref, node]) => withinScope(node) &&
    (node.programAccessibility?.role || roleOf(node, view.entries.get(ref))) === saved.role &&
    (!saved.identity.type || !node.attrs.type || saved.identity.type === node.attrs.type))
    .map(([, node]) => ({ node, target: describeTarget(view, node) }))
    .map(row => ({ ...row, ...score(saved, row.target) })).sort((a, b) => b.score - a.score);
  const candidates = rows.slice(0, 12).map(({ node, target, score }) => ({ ref: refOf(node), ...target, score }));
  if (patch) {
    // A repair selects a current candidate by its complete descriptor. Refs are
    // session-local, so they are evidence rather than patch input.
    const matches = rows.filter(row => row.target.name === patch.name && row.target.path === patch.path);
    if (matches.length === 1 && matches[0].target.path) return { ...matches[0], repaired: true };
  } else {
    const nearbyHeading = normalize(saved.headings[0]);
    const sharesHeading = row => row.target.headings.some(title => normalize(title) === nearbyHeading);
    // If the saved section is still visible, an exact name elsewhere is not enough.
    const headingStillVisible = nearbyHeading && (rows.some(sharesHeading) ||
      [...view.nodes.values()].some(node => node.visible && withinScope(node) &&
        normalize(clip(heading(node) ? textOf(node) : section(node) ? sectionName(node) : '')) === nearbyHeading));
    const ranked = rows.filter(row => row.termMatches && (!headingStillVisible || row.anchored || sharesHeading(row)));
    const [best, runnerUp] = ranked;
    if (best?.supported && (!runnerUp || best.score - runnerUp.score >= 12)) return best;
  }
  const labels = candidates.map(item => item.ref + ' ' + item.role + ' ' +
    (item.name || item.label || item.visibleText || item.term || '(unnamed)')).join(', ');
  const available = labels || 'none with role ' + saved.role + (inScope ? ' in the locator scope' : '');
  throw Object.assign(Error('Saved target "' + (saved.name || saved.label || saved.visibleText || saved.term || saved.role) +
    '" has no clear match. Candidates: ' + available), { candidates, saw: candidates, savedTarget: saved });
}
