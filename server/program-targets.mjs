import { clean, parents, textOf } from '../src/observe.mjs';
import { observedPath } from './mcp-locator.mjs';

const heading = node => /^h[1-6]$/.test(node.tag) || node.attrs.role === 'heading';
const section = node => ['main', 'section', 'article', 'fieldset', 'form', 'nav', 'aside', 'dialog'].includes(node.tag) ||
  ['region', 'group', 'dialog', 'tabpanel'].includes(node.attrs.role);
const normalize = value => clean(value).normalize('NFKC').toLowerCase().replace(/[\s:*]+$/, '');
const clip = value => clean(value).slice(0, 180);
const refOf = node => node.mcpRef ?? 'n' + node.backend;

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
  for (const ancestor of parents(node.parent)) {
    if (!section(ancestor) || headings.length >= 4) continue;
    const title = ancestor.children.find(child => child.visible && (heading(child) || child.tag === 'legend'));
    const label = clip(ancestor.attrs['aria-label'] || textOf(title));
    if (label && !headings.includes(label)) headings.push(label);
  }
  return headings;
}

export function describeTarget(view, node) {
  const entry = view.entries.get(refOf(node));
  const { attrs, tag } = node;
  const role = roleOf(node, entry);
  const label = clip(entry?.label);
  const name = clip(node.programAccessibility?.name ?? (attrs['aria-label'] || label ||
    (['textbox', 'combobox', 'searchbox', 'spinbutton'].includes(role) ? attrs.placeholder :
      entry?.text || textOf(node, 6) || attrs.title)));
  const position = node.parent?.children.filter(child => child.type === 1 && child.tag === tag && child.index < node.index).length;
  const identity = Object.fromEntries(['id', 'name', 'type', 'data-testid', 'placeholder'].filter(key =>
    attrs[key] && (key !== 'id' || /^[a-z][\w-]*$/i.test(attrs.id) && !/^(?:mui-|radix-|headlessui-|react-select-|r\d+$)/i.test(attrs.id)))
    .map(key => [key, clip(attrs[key])]));
  return { role: node.programAccessibility?.role || role, name, label, headings: headingsNear(node), position, tag,
    frame: node.frameSlot ?? '0:0', path: observedPath(node), identity };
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
  const nearby = saved.headings.filter(heading => candidate.headings.some(other => normalize(heading) === normalize(other))).length;
  const anchors = ['id', 'name', 'data-testid'].filter(key =>
    saved.identity[key] && saved.identity[key] === candidate.identity[key]).length;
  const samePath = Boolean(saved.path && candidate.path === saved.path);
  const position = saved.tag === candidate.tag && saved.position === candidate.position;
  const semantic = Math.max(name, label);
  // Position helps order candidates. It can't establish identity on its own.
  const supported = semantic === 1 || anchors > 0 || semantic >= 0.45 && (nearby || samePath) ||
    saved.tag === candidate.tag && samePath && nearby && semantic >= 0.2;
  return { supported, score: Math.round(semantic * 48) + anchors * 30 +
    Math.min(nearby, 2) * 9 + (samePath ? 8 : 0) + (position ? 3 : 0) + (saved.tag === candidate.tag ? 3 : 0) };
}

export function replayTarget(view, saved, patch) {
  const sameFrame = [...view.nodes.values()].filter(node => (node.frameSlot ?? '0:0') === saved.frame);
  const rows = sameFrame.map(node => ({ node, target: describeTarget(view, node) }))
    .filter(({ target }) => target.role === saved.role && (!saved.identity.type || !target.identity.type ||
      saved.identity.type === target.identity.type))
    .map(row => ({ ...row, ...score(saved, row.target) })).sort((a, b) => b.score - a.score);
  const [best, runnerUp] = rows;
  const candidates = rows.slice(0, 12).map(({ node, target, score }) => ({ ref: refOf(node), ...target, score }));
  if (patch) {
    // A repair selects a current candidate by its complete descriptor. Refs are
    // session-local, so they are evidence rather than patch input.
    const matches = rows.filter(row => row.target.name === patch.name && row.target.path === patch.path);
    if (matches.length === 1 && matches[0].target.path) return { ...matches[0], repaired: true };
  } else if (best?.supported && (!runnerUp || best.score - runnerUp.score >= 12)) {
    return best;
  }
  const labels = candidates.map(item => item.ref + ' ' + item.role + ' ' + (item.name || '(unnamed)')).join(', ');
  throw Object.assign(Error('Saved target "' + (saved.name || saved.label || saved.role) + '" has no clear match. Candidates: ' +
    (labels || 'none with role ' + saved.role)), { candidates, saw: candidates, savedTarget: saved });
}
