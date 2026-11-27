import { basename, join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { cityLocation, matches, onNode, readControl, variants } from './prove.mjs';
import { clean, parents, textOf } from './observe.mjs';
import { selectDryFile } from './file-proof.mjs';
import { performance } from 'node:perf_hooks';

import { challengeSelector, commitWords, commitAttrs } from './infer.mjs';
const fixtures = new URL('../fixtures', import.meta.url);
const word = value => clean(value).toLowerCase().replace(/[’]/g, "'");

function validateDispatch(command, value, guard, challengeSelector) {
  const el = this;
  const attrs = ['id', 'name', 'data-test', 'data-testid', 'data-et-name'];
  const control = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/;
  const commitText = new RegExp(guard[0], 'i');
  const commitAttribute = new RegExp(guard[1], 'i');
  const forbidden = node => {
    if (node.matches('input[type=submit],input[type=image]') ||
      node.tagName === 'BUTTON' && node.type === 'submit' && node.form) return true;
    if (node !== el && !control.test(node.tagName) && !node.matches('[role=button],[onclick],[tabindex]')) return false;
    if (node.matches('a[href]:not([href="#"])') && ['open', 'mouseOpen', 'mouseChoose', 'keyOpen', 'choose', 'check'].includes(command)) return true;
    const clickable = !node.matches('textarea,select,input:not([type=button],[type=reset],[type=image],[type=submit],[type=checkbox],[type=radio])');
    return clickable && ([node.getAttribute('aria-label'), node.getAttribute('value'), node.innerText]
      .some(label => commitText.test(label?.trim() ?? '')) ||
      attrs.some(name => commitAttribute.test(node.getAttribute(name) ?? '')));
  };
  if (/recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile/i.test(location.href) || el.closest(challengeSelector)) {
    throw Error('Verification control refused');
  }
  if (!el.isConnected || el.disabled || el.closest('[inert],[aria-disabled=true]')) throw Error('Control is unavailable');
  for (let node = el; node; node = node.parentElement ?? node.getRootNode().host) {
    if (forbidden(node)) throw Error('Commit or navigation refused at dispatch');
  }
  if (command === 'validateUpload') {
    if (el.type !== 'file') throw Error('Target is not a file input');
    const accepted = el.accept.toLowerCase().split(',').map(type => type.trim()).filter(Boolean);
    const name = value.toLowerCase();
    const mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.pdf') ? 'application/pdf' : '';
    if (accepted.length && !accepted.some(type => type.startsWith('.') ? name.endsWith(type) :
      type === mime || type.endsWith('/*') && mime.startsWith(type.slice(0, -1)))) {
      throw Error('File type is outside the input accept list');
    }
  }
}

function mutate(command, value, labels) {
  const el = this;
  const events = () => {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
  const before = window.__fcGuard?.blockedClicks;
  if (command === 'date') {
    if (el._flatpickr) el._flatpickr.setDate(value, true, 'Y-m-d');
    else if (el.classList.contains('hasDatepicker') && window.jQuery?.fn.datepicker) {
      const [year, month, day] = value.split('-').map(Number);
      window.jQuery(el).datepicker('setDate', new Date(year, month - 1, day));
      events();
    } else if (el.type === 'date') {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
      events();
    } else throw Error('Date control is unknown');
  } else if (command === 'fill' || command === 'search') {
    if (el.readOnly || el.type === 'file' || el.type === 'password' || command === 'search' && el.type !== 'search' && el.type !== 'text') throw Error('Field cannot accept text');
    el.focus();
    if (el.isContentEditable) el.textContent = value;
    else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      if (!el.matches('input,textarea')) throw Error('Unsupported text control');
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    }
    if (command === 'search') {
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      if (el.id === 'location-input' && el.classList.contains('location-input')) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: value.at(-1), bubbles: true, composed: true }));
      }
    }
    else events();
  } else if (command === 'choose' && el.tagName === 'SELECT') {
    const normalized = text => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const candidate = [...el.options].filter(option => !option.disabled &&
      (labels.some(label => normalized(label) === normalized(option.textContent)) ||
        labels.some(label => normalized(label) === normalized(option.value))));
    if (candidate.length !== 1) throw Error('Native option is missing or ambiguous');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, candidate[0].value);
    events();
  } else if (command === 'check') {
    const selected = el.checked ?? (el.getAttribute('aria-checked') === 'true');
    if (selected !== value) el.click();
  } else if (command === 'keyOpen' || command === 'keyClose') {
    if (!el.matches('[role=combobox]')) throw Error('Keyboard opener is not a combobox');
    el.focus();
    if (el.getRootNode().activeElement !== el) throw Error('Combobox focus could not be verified');
    return window === window.top;
  } else if (command === 'mouseOpen' || command === 'mouseChoose') {
    const event = new MouseEvent(command === 'mouseOpen' ? 'mousedown' : 'mouseup',
      { bubbles: true, cancelable: true, button: 0, buttons: command === 'mouseOpen' ? 1 : 0, view: window });
    Object.defineProperty(event, 'which', { value: 1 });
    el.dispatchEvent(event);
  } else {
    if (command === 'open' && el.matches('input')) el.focus();
    el.click();
  }
  if (window.__fcGuard?.blockedClicks !== before) throw Error('Click refused by capture guard');
}

const cssClass = node => node?.attrs.class ?? '';
const signature = control => [...parents(control.node)].slice(0, 4).map(cssClass).join(' ');
const closest = (field, controls, predicate) => {
  const nearby = [...parents(field.node)].slice(0, 5);
  const exact = controls.filter(c => c.visible && !c.commit && c.node.frame === field.node.frame && predicate(c));
  for (const ancestor of nearby) {
    const owned = exact.filter(c => [...parents(c.node)].includes(ancestor));
    if (owned.length === 1) return owned[0];
  }
};
const toggleFlyout = (field, controls) => closest(field, controls, c => c.kind === 'button' && /^toggle flyout$/i.test(c.label));
const reactOpener = field => {
  const named = n => /(?:^|\s)(?:[\w-]+__control|css-[\w-]+-control)(?:\s|$)/.test(cssClass(n));
  return [...parents(field.node)].slice(0, 5).find(named) ??
    field.node.children.find(named) ?? field.node;
};
const dropdownFamily = (entry, control, controls) => {
  const classes = signature(control);
  if (/select2/i.test(classes)) return 'Select2';
  if ((control.backing ?? control.node).tag === 'select') return 'native select';
  if (entry.family === 'greenhouse' && toggleFlyout(control, controls)) return 'Greenhouse';
  if (/react-select|\bselect__(?:control|container|input)\b/i.test(classes) ||
    /react-select/i.test(control.node.attrs.id ?? '')) return 'react-select';
  if (entry.family === 'greenhouse') return 'Greenhouse';
  if (entry.family === 'ashby') return 'Ashby';
  if (entry.family === 'lever') return 'Lever';
  if (entry.id === 'offline-poshmark') return 'Poshmark';
  if (entry.id === 'offline-facebook') return 'Facebook';
  return 'custom combobox';
};

const read = target => onNode(target, readControl);
const guardedMutation = `function(command, value, labels, guard, challenge) {
  (${validateDispatch.toString()}).call(this, command, value, guard, challenge);
  return (${mutate.toString()}).call(this, command, value, labels);
}`;
const guardedFill = `async function(command, value, labels, guard, challenge) {
  (${guardedMutation}).call(this, command, value, labels, guard, challenge);
  await Promise.resolve();
  return (${readControl.toString()}).call(this);
}`;

async function call(node, operation, value, labels = [], recordValue) {
  const args = [operation, value ?? null];
  const guard = [[commitWords.source, commitAttrs.source], challengeSelector];
  if (operation === 'date' || operation === 'validateUpload') {
    await onNode(node, validateDispatch, [...args, ...guard], { isolated: true });
    if (operation === 'validateUpload') return;
    return onNode(node, mutate, [...args, labels]);
  }
  if (operation === 'search') recordValue?.(value);
  return onNode(node, operation === 'fill' ? guardedFill : guardedMutation, [...args, labels, ...guard], { isolated: true });
}

async function openPicker(node, opener) {
  if (!['keyOpen', 'keyClose'].includes(opener)) return call(node, opener === 'flyout button' ? 'open' : opener);
  if (!await call(node, opener)) throw Error('Keyboard opener requires a top-level combobox');
  const key = opener === 'keyOpen' ? 'ArrowDown' : 'Escape';
  const input = { key, code: key, windowsVirtualKeyCode: opener === 'keyOpen' ? 40 : 27 };
  await node.session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...input });
  await node.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

function waitForOptions(milliseconds, hadOptions, priorText) {
  const el = this;
  const root = el.getRootNode();
  const leverLocation = el.matches('input#location-input.location-input');
  const selector = leverLocation ? '.dropdown-location' :
    '[role=option],.select__option,.select2-results__option--selectable,[data-option-index],.ashby-application-form-input-autocomplete-popup-result';
  const changed = () => {
    const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')].filter(Boolean).join(' ').split(/\s+/);
    const popup = ids.map(id => root.getElementById(id)).find(Boolean) ?? root;
    const options = [...popup.querySelectorAll(selector)].filter(node =>
      node.getClientRects().length && node.checkVisibility({visibilityProperty: true}));
    if (!options.length) return hadOptions && popup !== root && /\bNo options\b/i.test(popup.textContent);
    return !hadOptions || options.map(node => node.innerText).join('|') !== priorText;
  };
  return new Promise(resolve => {
    const observer = new MutationObserver(() => { if (changed()) finish(); });
    const timer = setTimeout(finish, milliseconds);
    function finish() { observer.disconnect(); clearTimeout(timer); resolve(); }
    observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'hidden', 'aria-controls', 'aria-expanded'] });
    if (changed()) finish();
  });
}

function score(option, key, value, family) {
  const labels = [option.label, option.own, option.node.attrs.value].filter(Boolean);
  if (labels.some(label => word(label) === word(value))) return 3;
  if (labels.some(label => matches(key, value, label, family))) return 2;
  return labels.some(label => {
    const text = word(label);
    if (key === 'category') return text.replace(/ shipping available$/, '') === word(value);
    if (key === 'country') return text.replace(/\s*(?:\(\+?\d+\)|\+\d+)$/, '') === word(value);
    if (key === 'condition' && family === 'offline') return text.startsWith(word(value.replace(/^Used - /, '')) + ' ');
    return ['authorized', 'sponsor', 'relocate'].includes(key) &&
      new RegExp('^' + word(value) + '[,. ]').test(text);
  }) ? 1 : 0;
}

function best(options, key, value, family) {
  const scored = options.map(option => [option, score(option, key, value, family)]).filter(([, points]) => points)
    .sort((a, b) => b[1] - a[1]);
  return scored[0] && scored[0][1] !== scored[1]?.[1] ? scored[0][0] : undefined;
}

function optionStyle(option) {
  const role = option.node.attrs.role;
  if (role === 'option') return 'role=option';
  if (role?.startsWith('menuitem')) return 'menu items';
  if (option.node.tag === 'a') return 'menu links';
  return 'popup controls';
}

export class Actor {
  constructor(entry, recipes, refresh) {
    this.entry = entry;
    this.recipes = recipes;
    this.refresh = refresh;
    this.pickers = new Map();
  }

  async execute(field, key, value, controls) {
    if (field.commit || field.popup) throw Error('Commit or popup target refused');
    const target = field.backing ?? field.node;
    const { kind } = field;
    const family = this.entry.family;
    const op = kind === 'choice' || kind === 'dropdown' ? 'choose' : kind === 'toggle' ? 'check' :
      kind === 'file' ? 'upload' : key === 'date' || target.attrs.type === 'date' ? 'date' : 'fill';
    const applied = op === 'check' ? typeof value === 'boolean' ? value : /^yes$/i.test(value) : value;
    this.recordValue?.(applied);
    let proofTarget = target;
    let recipe;
    let filled;
    if (op === 'upload') {
      if (!['photo', 'resume'].includes(key) || basename(value) !== value) throw Error('Invalid upload');
      await call(target, 'validateUpload', value);
      const root = await realpath(fixtures);
      const path = join(root, value);
      if (await realpath(path) !== path) throw Error('Select a synthetic fixture.');
      const file = await selectDryFile(target, path);
      return { op, onPage: file.files.map(item => item.name), verified: file.state === 'selected-not-sent', file };
    } else if (op === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Expected a calendar date in YYYY-MM-DD');
      const widget = /flatpickr/.test(cssClass(target)) ? 'flatpickr' :
        /hasDatepicker/.test(cssClass(target)) ? 'jQuery UI' : 'native date';
      await call(target, 'date', value);
      recipe = this.remember(widget, 'setDate', 'calendar value');
    } else if (kind === 'choice') {
      const option = best(field.choices, key, value, family);
      if (!option) throw Error('Radio option is missing or ambiguous');
      if (option.node.attrs.type === 'checkbox') await call(option.node, 'check', true);
      else await call(option.node, 'choose');
      proofTarget = option.node;
    } else if (kind === 'dropdown') {
      if (target.tag === 'select' && dropdownFamily(this.entry, field, controls) === 'native select') {
        const labels = [...variants(key, value), ...field.options.filter(label => matches(key, value, label, family))];
        await call(target, 'choose', value, labels);
        const name = ['ashby', 'greenhouse', 'lever'].includes(family) ? { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever' }[family] : 'native select';
        recipe = this.remember(name, 'native value setter', 'select.options', false, 'in-page');
      } else {
        recipe = await this.choose(field, key, value, controls);
      }
    } else {
      filled = await call(target, op, op === 'fill' ? String(applied) : applied);
    }
    const readBack = op === 'fill' ? filled : await read(proofTarget);
    const onPage = kind === 'choice' && proofTarget.attrs.type === 'checkbox' && readBack
      ? field.choices.find(option => option.node === proofTarget)?.label : readBack;
    const verified = matches(key, applied, onPage, family) ||
      key === 'city' && matches('location', cityLocation(applied, this.data), onPage, family);
    return { op, onPage, verified, recipe };
  }

  remember(family, opener, options, search = false, arrival = 'on-open') {
    const previous = this.recipes.get(family);
    const recipe = { family, opener, options, search, arrival };
    const known = previous ? [previous, ...(previous.alternates ?? [])] : [];
    const reused = known.some(item => item.opener === opener && item.options === options && item.arrival === arrival && item.search === search);
    if (!previous) this.recipes.set(family, recipe);
    if (previous && !reused) this.recipes.set(family, { ...previous, alternates: [...known.slice(1), recipe] });
    return { ...recipe, reused };
  }

  async choose(field, key, value, controls) {
    const detected = dropdownFamily(this.entry, field, controls);
    const family = this.entry.family === 'greenhouse' && detected === 'react-select' ? 'Greenhouse' : detected;
    const previous = this.recipes.get(family);
    const started = performance.now();
    const readStart = this.optionReads?.().length ?? 0;
    const leverLocation = family === 'Lever' && field.node.attrs.id === 'location-input';
    const trace = { family, openOptions: 0, searches: [], timeoutMs: leverLocation ? 1350 : 800, reads: [] };
    this.pickers.set(field.id, trace);
    const before = new Set(controls.filter(c => c.visible).map(c => c.key));
    const live = () => this.refresh();
    const owns = (current, option) => {
      const control = current.find(c => c.key === field.key) ?? field;
      const ids = [control.node.attrs['aria-controls'], control.node.attrs['aria-owns']].filter(Boolean).join(' ').split(/\s+/).filter(Boolean);
      return option.node.frame === field.node.frame && (!ids.length ||
        [...parents(option.node)].some(parent => ids.includes(parent.attrs.id)));
    };
    const fresh = current => {
      const visible = current.filter(c => c.kind === 'option' && c.popup && c.visible &&
        c.node.frame === field.node.frame && !c.commit && !before.has(c.key) &&
        (!leverLocation || /\bdropdown-location\b/.test(cssClass(c.node))));
      const owned = visible.filter(c => owns(current, c));
      if (owned.length) return owned;
      return new Set(visible.map(c => c.popup)).size === 1 ? visible : [];
    };
    const searchBox = current => current.find(c => (c.popup || /select2-search__field/.test(cssClass(c.node))) && c.visible &&
      !c.commit && !before.has(c.key) && c.node.frame === field.node.frame && c.node.tag === 'input' &&
      (c.node.attrs.type === 'search' || /select2-search__field|select__input/.test(cssClass(c.node))) &&
      (owns(current, c) || family === 'Select2' && /select2-search__field/.test(cssClass(c.node)))) ??
      current.find(c => c.key === field.key && c.node.tag === 'input' && !('readonly' in c.node.attrs));
    if (field.expanded) throw Error('Dropdown was already open');
    if (matches(key, value, await read(field.backing ?? field.node), this.entry.family)) {
      trace.arrival = 'already-selected';
      trace.ms = Math.round(performance.now() - started);
      return;
    }
    const useKey = ['react-select', 'Greenhouse'].includes(family) &&
      field.node.attrs.role === 'combobox' && /select__input/.test(cssClass(field.node));
    const flyout = family === 'Greenhouse' && !useKey && toggleFlyout(field, controls);
    let opener = leverLocation ? 'type to open' : flyout ? 'flyout button' : useKey ? 'keyOpen' :
      (previous?.opener === 'mouseOpen' || ['react-select', 'Select2'].includes(family) ? 'mouseOpen' : 'open');
    let openerNode = flyout?.node ?? (useKey || family !== 'react-select' ? field.node : reactOpener(field));
    if (!leverLocation) await openPicker(openerNode, opener);
    let current = leverLocation ? controls : await live();
    let options = fresh(current);
    if (!leverLocation && !flyout && !useKey && !options.length && current.find(c => c.key === field.key)?.expanded !== true &&
      ['Greenhouse', 'react-select', 'Ashby', 'Lever'].includes(family)) {
      opener = opener === 'mouseOpen' ? 'open' : 'mouseOpen';
      openerNode = useKey ? reactOpener(field) : openerNode;
      await openPicker(openerNode, opener);
      current = await live();
      options = fresh(current);
    }
    trace.opener = opener;
    trace.openOptions = options.length;
    trace.openLabels = options.slice(0, 8).map(option => option.label);
    const wait = async (node, priorOptions) => {
      await onNode(node, waitForOptions, [trace.timeoutMs, priorOptions.length > 0,
        priorOptions.map(option => option.own).join('|')]);
      current = await live();
      options = fresh(current);
    };
    const path = key === 'category' && family === 'Poshmark' ? value.split(' > ') : [value];
    const completeLocation = key === 'city' && cityLocation(value, this.data);
    const pick = (candidates, part) => best(candidates, key, part, this.entry.family) ??
      (completeLocation ? best(candidates, 'location', completeLocation, this.entry.family) : undefined);
    const searchFor = async (node, query) => {
      const geoPicker = leverLocation && ['city', 'location'].includes(key) || family === 'Greenhouse' && key === 'city';
      const clear = geoPicker && this.recordOptionQuery?.(query);
      try {
        await call(node, 'search', query, [], this.recordValue);
        await wait(node, options);
      } finally {
        if (clear) clear();
      }
    };
    let recipe;
    for (const part of path) {
      const preferred = previous ? options.filter(option => optionStyle(option) === previous.options) : options;
      let option = pick(preferred, part) ?? pick(options, part);
      const search = searchBox(current);
      if (search && (!option || family === 'Select2')) {
        const searchValue = String(key === 'consent' ? variants(key, value)[1] ?? part : part);
        const prefix = leverLocation ? searchValue.split(',')[0] : searchValue.slice(0, 8).trimEnd();
        const query = family === 'Select2' ? searchValue : prefix;
        trace.searches.push(query);
        await searchFor(search.node, query);
        option = pick(options, part);
        if (!option && query !== searchValue && (options.length || leverLocation)) {
          trace.searches.push(searchValue);
          await searchFor(search.node, searchValue);
          option = pick(options, part);
        }
      } else if (!option && !options.length && (flyout || current.find(c => c.key === field.key)?.expanded)) {
        await wait(field.node, options);
        option = pick(options, part);
      }
      trace.reads = this.optionReads?.().slice(readStart) ?? [];
      trace.arrival = trace.reads.some(read => read.method === 'GET') ? 'after-typing-get' :
        trace.reads.some(read => read.optionLookup) ? 'after-typing-blocked-post' :
        trace.openOptions ? 'on-open' : trace.searches.length && options.length ? 'after-typing-dom' : options.length ? 'on-open' : 'unobserved';
      trace.options = options.length;
      trace.labels = options.slice(0, 8).map(item => item.label);
      trace.ms = Math.round(performance.now() - started);
      if (options.length) recipe = this.remember(family, opener, optionStyle(option ?? options[0]), trace.searches.length > 0, trace.arrival);
      if (!option) {
        if (trace.arrival === 'after-typing-blocked-post') {
          trace.recipe = this.remember(family, opener, 'autocomplete popup', true, trace.arrival);
        }
        trace.popupText = current.filter(control => control.popup && control.visible && !before.has(control.key))
          .slice(0, 8).map(control => control.label);
        const ownedPopup = current.find(c => c.key === field.key)?.node.attrs['aria-controls'];
        if (ownedPopup) trace.popupText.push(textOf(current.find(c => c.node.attrs.id === ownedPopup)?.node));
        if (opener === 'keyOpen') {
          const liveInput = searchBox(current);
          if (liveInput) await openPicker(liveInput.node, 'keyClose').catch(() => {});
        }
        else if (flyout || current.find(c => c.key === field.key)?.expanded) await openPicker(openerNode, opener);
        throw Error(`${family} option is missing or ambiguous`);
      }
      await call(option.node, leverLocation ? 'mouseOpen' : family === 'Select2' ? 'mouseChoose' : 'choose');
      if (part !== path.at(-1)) {
        current = await live();
        options = fresh(current);
      }
    }
    return recipe;
  }
}
