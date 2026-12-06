import { commitWords, commitAttrs } from '../extension/click-policy.js';
export { commitWords, commitAttrs, challengeSelector } from '../extension/click-policy.js';
import { clean, parents, textOf } from './observe.mjs';

const interactive = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'combobox',
  'listbox', 'textbox', 'searchbox', 'spinbutton', 'option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab']);
const popupNames = /listbox|menu|popover|calendar|datepicker|dropdown[_-]?menu|select2-results|autocomplete-popup|(?:^|[\s_-])(?:flyout(?:__content)?|select__menu|dropdown__content|dropdown-results)(?:$|[\s_-])/i;
export const looksCommit = name => commitWords.test(clean(name));
const challengeNode = node => /(?:recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile)/i.test(node.documentURL) ||
  [...parents(node)].some(p => 'data-sitekey' in p.attrs ||
    /^(?:challenge-(?:stage|form)|cf-chl-|recaptcha)/i.test(p.attrs.id ?? '') ||
    /(?:recaptcha|hcaptcha|cf-turnstile)/i.test(p.attrs.class ?? ''));
export const isCommitAttribute = name => commitAttrs.test(clean(name));

export function popupNode(node) {
  return [...parents(node.parent)].find(parent => {
    const { attrs } = parent;
    const classes = (attrs.class ?? '').split(/\s+/).filter(name =>
      !['react-datepicker-wrapper', 'react-datepicker__input-container'].includes(name)).join(' ');
    return attrs.role === 'dialog' || popupNames.test([attrs.role, classes, attrs['data-test'], attrs.id, attrs['aria-label']].join(' '));
  });
}

function meaning(node, popup) {
  const { tag, attrs: a, events } = node;
  const role = (a.role ?? '').toLowerCase();
  const type = (a.type ?? '').toLowerCase();
  if (['hidden', 'password'].includes(type)) return;
  if (tag === 'input') {
    if (type === 'file') return 'file';
    if (type === 'checkbox') return 'toggle';
    if (type === 'radio') return 'choice';
    if (/^(submit|reset|button|image)$/.test(type)) return 'button';
    if (a.list || role === 'combobox' || a.id === 'location-input' && /\blocation-input\b/.test(a.class ?? '')) return 'dropdown';
    return 'text';
  }
  if (tag === 'textarea' || 'contenteditable' in a && a.contenteditable !== 'false') return 'text';
  if (tag === 'select') return 'dropdown';
  if (tag === 'option') return;
  if (popup && /(?:select__option|select2-results__option--selectable|dropdown-location|autocomplete-popup-result)(?:\s|$)/.test(a.class ?? '')) return 'option';
  const listens = events.length > 0 || 'onclick' in a || 'onkeydown' in a;
  const hint = [a.class, a['data-test'], a['data-testid']].join(' ');
  if (popup && (['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox'].includes(role) ||
    tag === 'a' && (!a.href || a.href === '#') || /flatpickr-day/.test(hint) && !/flatpickr-disabled|prevMonthDay|nextMonthDay/.test(hint) || tag === 'li' && (listens || node.style?.cursor === 'pointer') ||
    tag === 'button' || ['li', 'div'].includes(tag) && 'data-option-index' in a || role === 'button' && popup.attrs['aria-label'] === 'Dropdown menu')) return 'option';
  if (/\bselect2-selection__rendered\b/.test(hint)) return;
  if (['combobox', 'listbox'].includes(role) || ['listbox', 'menu', 'true'].includes(a['aria-haspopup']) ||
    /(?:dropdown|select2)[_-]+(?:selector|selection)|\b(?:select|datepicker)[_-]trigger\b/i.test(hint)) return 'dropdown';
  if (role === 'checkbox' || role === 'switch') return 'toggle';
  if (role === 'radio' || role === 'option') return 'choice';
  if (['textbox', 'searchbox', 'spinbutton'].includes(role)) return 'text';
  if (tag === 'a' && a.href || role === 'link') return 'link';
  if (tag === 'button' || tag === 'summary' || interactive.has(role)) return 'button';
  if (!/^(div|span|li|label|a|td|svg)$/.test(tag)) return;
  if (listens || (a.tabindex != null && Number(a.tabindex) >= 0) ||
    node.style?.cursor === 'pointer' && node.parent?.style?.cursor !== 'pointer') return 'button';
}

function nearby(node, texts) {
  if (!node.box) return '';
  const [x, y, width, height] = node.box;
  let best = { score: 100 };
  for (const candidate of texts) {
    if (candidate.frame !== node.frame || [...parents(candidate)].includes(node)) continue;
    const text = candidate.renderedText || candidate.text;
    if (text.length > 100) continue;
    const [tx, ty, tw, th] = candidate.box;
    const across = Math.abs(tx - x);
    const above = y - (ty + th);
    const left = x - (tx + tw);
    const middles = Math.abs(ty + th / 2 - (y + height / 2));
    const nearbySide = left >= -4 && left < 100 && middles <= Math.max(8, height / 2);
    const nearbyTop = above >= -3 && above < 70 && tx < x + width && tx + tw >= x - 10;
    const score = nearbySide ? left + middles * 2 : nearbyTop ? above + across / 4 + 3 : Infinity;
    if (score < best.score) best = { score, text };
  }
  return clean(best.text);
}

function contextTables(nodes) {
  const ids = new Map();
  const labels = new Map();
  const texts = [];
  const preceding = new Map();
  const newestHeading = new Map();
  for (const node of nodes) {
    const a = node.attrs;
    if (a.id) ids.set(node.frame + ':' + a.id, node);
    if (node.tag === 'label' && a.for) labels.set(node.frame + ':' + a.for, node);
    if (node.type === 3 && node.visible && clean(node.renderedText || node.text)) texts.push(node);
    if (node.visible && /^(h[1-6]|legend)$/.test(node.tag)) newestHeading.set(node.frame, textOf(node));
    preceding.set(node, newestHeading.get(node.frame));
  }
  return { ids, labels, texts, preceding };
}

function describe(node, kind, tables) {
  const a = node.attrs;
  const resolve = id => tables.ids.get(node.frame + ':' + id);
  const referenced = (a['aria-labelledby'] ?? '').split(/\s+/).map(id => textOf(resolve(id))).join(' ');
  const wrap = [...parents(node.parent)].find(p => p.tag === 'label');
  const native = textOf(tables.labels.get(node.frame + ':' + a.id)) || textOf(wrap);
  const fileGroup = kind === 'file' && /^attach$/i.test(clean(native)) &&
    [...parents(node.parent)].find(p => p.attrs.role === 'group' && p.attrs['aria-labelledby']);
  const fileLabel = fileGroup && fileGroup.attrs['aria-labelledby'].split(/\s+/).map(id => textOf(resolve(id))).join(' ');
  const nearbyText = kind === 'option' ? '' : nearby(node, tables.texts);
  const own = textOf(node);
  const mutable = kind === 'dropdown' && !/^(input|select)$/.test(node.tag);
  const attribute = clean(fileLabel || native || referenced || a['aria-label'] || a.title || a.alt);
  const literalText = node.tag === 'label' ? node.children.filter(child => child.type === 3).map(child => child.text).join(' ') : '';
  const stable = clean(fileLabel || native || referenced || a['aria-label'] || a.title || a.alt ||
    (mutable ? a['data-key'] || node.parent?.attrs['data-key'] || literalText || nearbyText : '') ||
    a.placeholder || a.name || a['data-vv-name']);
  const label = clean((kind === 'option' ? own : '') || attribute || (mutable ? stable || own : '') || (
    /^(button|choice|toggle|option|link)$/.test(kind) ? own : ''
  ) || a.placeholder || (node.tag === 'input' && /^(submit|button|image)$/.test(a.type) ? a.value : '') ||
    a['data-vv-name'] || nearbyText || a.name || a.id || (kind === 'file' ? a.accept : ''));
  const container = [...parents(node.parent)].find(p => /^(fieldset|section|form|main)$/.test(p.tag) ||
    ['form', 'dialog', 'group', 'radiogroup'].includes(p.attrs.role));
  const legend = container?.children.find(child => child.tag === 'legend');
  const group = clean(textOf(legend) || container?.attrs['aria-label'] || tables.preceding.get(node) || 'Page');
  let value = node.nativeValue;
  if (kind === 'toggle' || kind === 'choice') value = node.checked || a['aria-checked'] === 'true';
  if (kind === 'option') value = node.selected || a['aria-selected'] === 'true';
  if (kind === 'text' && 'contenteditable' in a) value = own;
  if (mutable) value = node.children.flatMap(child => child.type === 1 ? [textOf(child)] : [])
    .filter(Boolean).join(' ') || own;
  const options = node.tag === 'select' ? [...(function* walk(n) {
    for (const child of n.children) {
      if ('disabled' in child.attrs) continue;
      if (child.tag === 'option') yield child;
      else yield* walk(child);
    }
  })(node)].map(option => clean(option.attrs.label || option.children.map(child => child.text).join(' '))) : [];
  return { label, attribute, nearbyText, stable: stable || label, value, options, group, own, expanded: a['aria-expanded'] === 'true' };
}

export function infer(observed, registry, { focus = false } = {}) {
  const tables = contextTables(observed.nodes);
  const controls = [];
  const nativeForms = new Set(observed.nodes.filter(node => node.tag === 'form' && node.visible));
  for (const node of observed.nodes) {
    if (node.type !== 1 || challengeNode(node)) continue;
    const a = node.attrs;
    const popup = popupNode(node);
    const kind = meaning(node, popup);
    if (!kind || 'disabled' in a || a['aria-disabled'] === 'true' || 'readonly' in a && !/date|flatpickr|combobox/i.test([a.id, a.class, a.role].join(' '))) continue;
    if (!node.visible && !['file', 'dropdown', 'toggle', 'choice'].includes(kind)) continue;
    if (!node.visible && node.tag !== 'input' && node.tag !== 'select') continue;
    if ([...parents(node)].some(p => ('hidden' in p.attrs || 'inert' in p.attrs) && p !== node) && !node.visible) continue;
    if (node.style?.['pointer-events'] === 'none' && ['link', 'option', 'button'].includes(kind)) continue;
    // Frameworks attach delegate listeners to large containers. Their descendant controls get the IDs.
    if (kind === 'button' && !a.role && node.children.some(c => /^(button|label|input|select|textarea)$/.test(c.tag))) continue;
    const info = describe(node, kind, tables);
    const reactInput = kind === 'dropdown' && node.tag === 'input' && /\bselect__input\b/.test(a.class ?? '');
    const reactOption = kind === 'option' && node.tag === 'div' && a.role === 'option' && popup?.attrs.role === 'listbox' &&
      /\bselect__option\b/.test(a.class ?? '') && !['href', 'onclick', 'formaction', 'formtarget'].some(attr => attr in a);
    const commit = /^(submit|image)$/.test(a.type) ||
      node.tag === 'button' && (!a.type || a.type === 'submit') && Boolean(a.form || [...parents(node.parent)].find(p => p.tag === 'form')) ||
      ['button', 'link', 'dropdown', 'option'].includes(kind) && (
        !reactInput && [info.label, info.own, a['aria-label'], a.value].some(name =>
          looksCommit(reactOption ? clean(name).replace(/\backnowledge\/confirm receipt of this policy\b/gi, '') : name)) ||
        [a.id, a.name, a['data-test'], a['data-testid'], a['data-et-name']].some(isCommitAttribute));
    const form = [...parents(node.parent)].find(p => nativeForms.has(p) || p.attrs.role === 'form');
    const key = node.frame + ':' + node.backend;
    if (!registry.has(key)) registry.set(key, registry.size + 1);
    controls.push({ ...info, id: registry.get(key), kind, node, commit, popup, form, key, visible: Boolean(node.visible) });
  }
  // Keep hidden native selects available as controls and bind them to adjacent visual dropdowns.
  for (const control of controls.filter(c => c.kind === 'dropdown' && c.node.tag === 'select' &&
    (!c.visible || /select2-hidden-accessible/.test(c.node.attrs.class ?? '')))) {
    const siblings = control.node.parent?.children ?? [];
    const next = siblings.slice(siblings.indexOf(control.node) + 1).find(node => node.type === 1);
    const custom = controls.find(c => c.visible && c.kind === 'dropdown' &&
      (/select2-hidden-accessible/.test(control.node.attrs.class ?? '')
        ? [...parents(c.node)].includes(next) && c.node.attrs.role === 'combobox'
        : c.node.parent === control.node.parent));
    if (custom) { custom.backing = control.node; custom.options = control.options; control.proxy = custom.id; }
  }
  const formHasFields = focus && controls.some(c => c.form && ['file', 'text', 'toggle', 'dropdown'].includes(c.kind));
  return controls.filter(c => !c.proxy && (!formHasFields || c.form || c.popup || c.commit ||
    !['button', 'link'].includes(c.kind)));
}
