import { clean, parents, textOf } from '../src/observe.mjs';
import { locatorCall, refOf, targetName, targetHint } from '../src/mcp-targets.mjs';

export const locatorEdits = new Set(['click', 'hover', 'fill', 'selectOption', 'check', 'uncheck',
  'press', 'setInputFiles', 'dragTo', 'fillRichText']);

export function locatorScope(spec) {
  // A trailing nth selects a match of the last selector. Only earlier
  // selectors constrain where a replacement control can live.
  const end = spec.findLastIndex(part => part.by !== 'nth');
  const frame = spec.findLastIndex(part => part.by === 'frame');
  if (end > frame + 1) return spec.slice(0, end);
}

export function usesCurrentTextMatch(spec, method) {
  if (!['innerText', 'textContent'].includes(method)) return false;
  const selector = spec.findLast(part => !['nth', 'filter'].includes(part.by));
  if (selector?.by === 'text' && typeof selector.value?.contains === 'string') return true;
  return spec.some(part => part.by === 'nth') && spec.every(part => ['css', 'nth', 'frame'].includes(part.by));
}

export function locatorPattern(value) {
  if (typeof value === 'string' && value.trim() && value.length <= 250) return value;
  if (typeof value?.contains === 'string' && value.contains.length <= 100 &&
      /^\^?[\p{L}\p{N} _'’:/-]+(?:\|[\p{L}\p{N} _'’:/-]+)*\$?$/u.test(value.contains) &&
      ['', 'i', 'u', 'iu'].includes(value.flags)) return new RegExp(value.contains, value.flags);
  throw Error('Use visible text, or a regular expression with literal text, anchors or alternatives.');
}

export { locatorPaths } from '../extension/program-queries.js';

export function observedPath(node) {
  return [...parents(node)].reverse().flatMap(part => {
    if (part.type === 11 && part.shadow) return ['#shadow'];
    if (part.type !== 1 || !part.parent) return [];
    // CDP includes CSS pseudo-elements in the snapshot, but DOM.children omits them.
    const index = part.parent.children.filter(item => item.index < part.index && item.type === 1 && !item.tag.startsWith('::')).length;
    return [part.tag + ':' + index];
  }).join('/');
}

export function locatorError(view, spec, method, matches = [], arg, ambiguous = matches.length > 1) {
  const query = [...spec].reverse().find(part => ['label', 'text', 'role', 'placeholder'].includes(part.by));
  const term = query?.name ?? query?.value;
  const wanted = targetName(term?.contains?.replace(/^\^|\$$/g, '') ?? term);
  const actionable = entry => method === 'setInputFiles' ? entry.controlKind === 'file' :
    method === 'fill' ? ['text', 'textarea', 'dropdown'].includes(entry.controlKind) :
      method === 'selectOption' ? ['dropdown', 'choice'].includes(entry.controlKind) :
        ['control', 'button', 'link'].includes(entry.kind);
  const likely = [...view.entries].filter(([, entry]) => {
    const name = targetName(entry.label ?? entry.text);
    return wanted && name && (name.includes(wanted) || wanted.includes(name));
  });
  const isExact = entry => targetName(entry.label ?? entry.text) === wanted;
  const rank = entry => Number(actionable(entry)) * 2 + Number(isExact(entry));
  const ranked = likely.sort(([, a], [, b]) => rank(b) - rank(a));
  const fallback = [...view.entries].filter(([, entry]) => ['control', 'button', 'link'].includes(entry.kind));
  const related = matches.length ? matches : (ranked.length ? ranked : fallback).slice(0, 6).map(([, entry]) => entry.node);
  const next = node => {
    const ref = refOf(node);
    const entry = view.entries.get(ref);
    const hint = entry ? targetHint(ref, entry) : [ref, node.attrs.role ?? node.tag, clean(textOf(node)).slice(0, 58)].filter(Boolean).join(' ');
    return { ref, id: node.mcpId, hint, call: locatorCall(ref, method === 'evaluate' ? 'innerText' : method, arg) };
  };
  const candidates = related.slice(0, 6).map(next);
  const exact = ranked.filter(([, entry]) => actionable(entry) && isExact(entry));
  const command = ambiguous ? 'return await see("full")' : candidates.length && (matches.length || exact.length === 1) ? candidates[0].call :
    ranked.length ? 'return await read(' + JSON.stringify(candidates[0].ref) + ')' : 'return await see("full")';
  const reason = ambiguous ? 'Ambiguous locator.' : 'Locator has no visible match.';
  return Object.assign(Error(reason + ' Next call: ' + command +
    (candidates.length ? '. Candidates: ' + candidates.slice(0, 3).map(candidate => candidate.hint).join(' | ') : '')),
    { saw: { candidates, next: command }, retryLocator: !ambiguous && matches.length === 0 });
}
