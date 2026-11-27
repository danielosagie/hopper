import { basename, resolve as pathResolve } from 'node:path';
import { matches, onNode, readControl, variants } from './prove.mjs';
import { clean, parents } from './observe.mjs';

import { challengeSelector } from './infer.mjs';
const word = value => clean(value).toLowerCase().replace(/[’]/g, "'");
const clickPattern = /^(?:(?:quick|easy|one.click)\s+)?(?:submit|apply|send|post(?!al)|publish|next|continue|finish|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+this\s+item|place\s+order|pay)(?:\b|$)/i;
const attrPattern = /(?:^|[-_\s])(?:submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save)(?:$|[-_\s])/i;

function mutate(command, value, labels, guard, challengeSelector) {
  const el = this;
  const attrs = ['id', 'name', 'data-test', 'data-testid', 'data-et-name'];
  const control = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/;
  const forbidden = node => {
    if (node.matches('input[type=submit],input[type=image]') ||
      node.tagName === 'BUTTON' && node.type === 'submit' && node.form) return true;
    if (node !== el && !control.test(node.tagName) && !node.matches('[role=button],[onclick],[tabindex]')) return false;
    if (node.matches('a[href]:not([href="#"])') && ['open', 'mouseOpen', 'mouseChoose', 'keyOpen', 'choose', 'check'].includes(command)) return true;
    const clickable = !node.matches('textarea,select,input:not([type=button]):not([type=reset]):not([type=image]):not([type=submit])');
    return clickable && ([node.getAttribute('aria-label'), node.getAttribute('value'), node.innerText]
      .some(label => new RegExp(guard[0], 'i').test(label?.trim() ?? '')) ||
      attrs.some(name => new RegExp(guard[1], 'i').test(node.getAttribute(name) ?? '')));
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
    return;
  }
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
    if (command === 'search') el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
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
  } else if (command === 'keyOpen') {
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
const call = (node, operation, value, labels = []) =>
  onNode(node, mutate, [operation, value ?? null, labels, [clickPattern.source, attrPattern.source], challengeSelector]);

async function openPicker(node, opener) {
  if (opener !== 'keyOpen') return call(node, opener === 'flyout button' ? 'open' : opener);
  if (!await call(node, 'keyOpen')) throw Error('Keyboard opener requires a top-level combobox');
  const arrow = { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 };
  await node.session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...arrow });
  await node.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...arrow });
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
  }

  async execute(field, key, value, controls) {
    if (field.commit || field.popup) throw Error('Commit or popup target refused');
    const target = field.backing ?? field.node;
    const { kind } = field;
    const family = this.entry.family;
    const op = kind === 'choice' || kind === 'dropdown' ? 'choose' : kind === 'toggle' ? 'check' :
      kind === 'file' ? 'upload' : key === 'date' || target.attrs.type === 'date' ? 'date' : 'fill';
    const applied = op === 'check' ? typeof value === 'boolean' ? value : /^yes$/i.test(value) : value;
    let proofTarget = target;
    let recipe;
    if (op === 'upload') {
      if (!['photo', 'resume'].includes(key) || basename(value) !== value) throw Error('Invalid upload');
      await call(target, 'validateUpload');
      await target.session.send('DOM.setFileInputFiles', { backendNodeId: target.backend, files: [pathResolve('fixtures', value)] });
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
        const labels = [...variants(key, value), ...(key === 'country' && value === 'United States' && /phone/.test(field.group.toLowerCase()) ? ['+1'] : [])];
        await call(target, 'choose', value, labels);
        recipe = this.remember('native select', 'native value setter', 'select.options');
      } else {
        recipe = await this.choose(field, key, String(value), controls);
      }
    } else {
      await call(target, op, op === 'fill' ? String(applied) : applied);
    }
    const readBack = await read(proofTarget);
    const onPage = kind === 'choice' && proofTarget.attrs.type === 'checkbox' && readBack
      ? field.choices.find(option => option.node === proofTarget)?.label : readBack;
    return { op, onPage, verified: matches(key, applied, onPage, family), recipe };
  }

  remember(family, opener, options, search = false) {
    const previous = this.recipes.get(family);
    const recipe = { family, opener, options, search };
    if (!previous) this.recipes.set(family, recipe);
    return { ...recipe, reused: Boolean(previous && previous.opener === opener && previous.options === options) };
  }

  async choose(field, key, value, controls) {
    const family = dropdownFamily(this.entry, field, controls);
    const previous = this.recipes.get(family);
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
        c.node.frame === field.node.frame && !c.commit && !before.has(c.key));
      const owned = visible.filter(c => owns(current, c));
      if (owned.length) return owned;
      return new Set(visible.map(c => c.popup)).size === 1 ? visible : [];
    };
    const searchBox = current => current.find(c => (c.popup || /select2-search__field/.test(cssClass(c.node))) && c.visible && !c.commit && !before.has(c.key) &&
      c.node.frame === field.node.frame && c.node.tag === 'input' &&
      (c.node.attrs.type === 'search' || /select2-search__field|select__input/.test(cssClass(c.node)))) ??
      current.find(c => c.key === field.key && c.node.tag === 'input' && !('readonly' in c.node.attrs));
    if (field.expanded) throw Error('Dropdown was already open');
    const useKey = ['react-select', 'Greenhouse'].includes(family) &&
      field.node.attrs.role === 'combobox' && /select__input/.test(cssClass(field.node));
    const flyout = family === 'Greenhouse' && !useKey && toggleFlyout(field, controls);
    let opener = flyout ? 'flyout button' : useKey ? 'keyOpen' :
      previous?.opener ?? (['react-select', 'Select2'].includes(family) ? 'mouseOpen' : 'open');
    let openerNode = flyout?.node ?? (useKey || family !== 'react-select' ? field.node : reactOpener(field));
    await openPicker(openerNode, opener);
    let current = await live();
    let options = fresh(current);
    if (!flyout && !options.length && current.find(c => c.key === field.key)?.expanded !== true &&
      ['Greenhouse', 'react-select', 'Ashby', 'Lever'].includes(family)) {
      opener = opener === 'mouseOpen' ? 'open' : 'mouseOpen';
      openerNode = useKey ? reactOpener(field) : openerNode;
      await openPicker(openerNode, opener);
      current = await live();
      options = fresh(current);
    }
    const popupTrace = () => {
      const describe = node => [node.tag, node.attrs.role, node.attrs.id, cssClass(node), node.attrs['aria-expanded']];
      return {
        opener: describe(openerNode),
        vicinity: [...parents(field.node)].slice(0, 3).flatMap(node =>
          [describe(node), ...node.children.filter(c => c.type === 1).slice(0, 4).map(describe)]),
        visible: current.filter(c => c.visible && !before.has(c.key) && c.node.frame === field.node.frame)
          .slice(0, 12).map(c => [c.kind, c.label, ...describe(c.node)]),
      };
    };
    const path = key === 'category' && family === 'Poshmark' ? value.split(' > ') : [value];
    let recipe;
    for (const part of path) {
      const preferred = previous ? options.filter(option => optionStyle(option) === previous.options) : options;
      let option = best(preferred, key, part, this.entry.family) ?? best(options, key, part, this.entry.family);
      let searched = false;
      const search = searchBox(current);
      if (search && (!option || family === 'Select2')) {
        await call(search.node, 'search', part);
        current = await live();
        options = fresh(current);
        option = best(options, key, part, this.entry.family);
        searched = true;
      }
      if (options.length) recipe = this.remember(family, opener, optionStyle(option ?? options[0]), searched);
      if (!option) {
        // Close this run's picker so a failed match cannot affect the next field.
        if (opener !== 'keyOpen' && options.length && (flyout || current.find(c => c.key === field.key)?.expanded)) {
          const openerNode = flyout?.node ?? (family === 'react-select' ? reactOpener(field) : field.node);
    await openPicker(openerNode, opener);
        }
        throw Error(`${family} option is missing or ambiguous. ${JSON.stringify(popupTrace())}`);
      }
      await call(option.node, family === 'Select2' ? 'mouseChoose' : 'choose');
      if (part !== path.at(-1)) {
        current = await live();
        options = fresh(current);
      }
    }
    return recipe;
  }
}
