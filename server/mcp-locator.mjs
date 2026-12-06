import { parents } from '../src/observe.mjs';
import { refOf, targetName, targetHint } from '../src/mcp-targets.mjs';

export const locatorEdits = new Set(['click', 'hover', 'fill', 'selectOption', 'check', 'uncheck',
  'press', 'setInputFiles', 'dragTo', 'fillRichText']);

export function locatorPattern(value) {
  if (typeof value === 'string' && value.trim() && value.length <= 250) return value;
  if (typeof value?.contains === 'string' && value.contains.length <= 100 &&
      /^\^?[\p{L}\p{N} _'’:/-]+(?:\|[\p{L}\p{N} _'’:/-]+)*\$?$/u.test(value.contains) &&
      ['', 'i', 'u', 'iu'].includes(value.flags)) return new RegExp(value.contains, value.flags);
  throw Error('Use visible text, or a regular expression with literal text, anchors or alternatives.');
}

// Pair the rendered Playwright match with the node used by Hopper's typed actions.
// Keep the shadow boundaries in the path and reject any non-unique pair.
export function locatorPaths(elements) {
  return (Array.isArray(elements) ? elements.slice(0, 8) : [elements]).map(element => {
    const path = [];
    for (let node = element; node; ) {
      const parent = node.parentNode;
      path.push(node.localName + ':' + Array.prototype.indexOf.call(parent.children, node));
      if (parent instanceof ShadowRoot) path.push('#shadow');
      node = parent instanceof ShadowRoot ? parent.host : node.parentElement;
    }
    return path.reverse().join('/');
  });
}

export function observedPath(node) {
  return [...parents(node)].reverse().flatMap(part => {
    if (part.type === 11 && part.shadow) return ['#shadow'];
    if (part.type !== 1 || !part.parent) return [];
    const index = part.parent.children.filter(item => item.index < part.index && item.type === 1).length;
    return [part.tag + ':' + index];
  }).join('/');
}

export function locatorError(view, spec, method, matches = [], arg) {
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
    const hint = view.entries.get(ref);
    const argument = arg == null ? '' : JSON.stringify(arg).slice(0, 350);
    return { ref, id: node.mcpId, hint: hint ? targetHint(ref, hint) : ref + ' ' + (node.attrs.role ?? node.tag),
      call: 'await page.getByRef(' + JSON.stringify(ref) + ').' + method + '(' + argument + ')' };
  };
  const candidates = related.slice(0, 6).map(next);
  const exact = ranked.filter(([, entry]) => actionable(entry) && isExact(entry));
  const command = candidates.length && (matches.length || exact.length === 1) ? candidates[0].call :
    ranked.length ? 'return await read(' + JSON.stringify(candidates[0].ref) + ')' : 'return await see("full")';
  const reason = matches.length > 1 ? 'Ambiguous locator.' : 'Locator has no visible match.';
  return Object.assign(Error(reason + ' Next call: ' + command +
    (candidates.length ? '. Candidates: ' + candidates.slice(0, 3).map(candidate => candidate.hint).join(' | ') : '')),
    { saw: { candidates, next: command }, retryLocator: matches.length === 0 });
}
