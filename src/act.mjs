import { bankOptions } from '../server/task-answer-bank.mjs';
import { guardedFill, guardedMutation, mutate, readClickCount, validateMutation, waitForOptions } from '../extension/dispatch.js';
import { basename, join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { cityLocation, matches, onNode, readControl, variants } from './prove.mjs';
import { clean, parents, textOf } from './observe.mjs';
import { looksCommit } from './infer.mjs';
import { selectDryFile, selectAttachedFile } from './file-proof.mjs';
import { performance } from 'node:perf_hooks';
import { pause } from './timing.mjs';

const fixtures = new URL('../fixtures', import.meta.url);
const word = value => clean(value).toLowerCase().replace(/[’]/g, "'");
const pathParts = value => typeof value === 'string' ? value.split(/\s*[>›]\s*/).map(clean).filter(Boolean) : [];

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

const samePickerOptions = (saved, visible) => {
  const normalized = options => bankOptions(options).map(label => label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()).sort();
  return JSON.stringify(normalized(saved)) === JSON.stringify(normalized(visible));
};

const dropdownMenu = node => node?.attrs.role === 'dialog' && node.attrs['aria-label'] === 'Dropdown menu';

// The tray permits button-like rows only inside a popup opened by the current disclosure.
function allowedOpenedPickerRow(option, before) {
  const { node, popup } = option;
  return dropdownMenu(popup) && !before.has(popup.backend) && option.label.trim() &&
    !['formaction', 'formtarget', 'href'].some(name => name in node.attrs) &&
    !/\b(?:requestSubmit|submit|open)\s*\(/.test(node.attrs.onclick ?? '') &&
    !looksCommit(option.label) && !/\b(?:purchase|payment|promote|boost|upgrade|agree|consent)\b|[$€£]\s*[1-9]/i.test(option.label);
}

const read = target => onNode(target, readControl);
async function call(node, operation, value, labels = [], recordValue) {
  const args = [operation, value ?? null];
  if (operation === 'date' || operation === 'validateUpload') {
    await onNode(node, validateMutation, args, { isolated: true });
    if (operation === 'validateUpload') return;
    return onNode(node, mutate, [...args, labels]);
  }
  if (operation === 'search') await recordValue?.(value);
  const actsOnClick = ['choose', 'check', 'open'].includes(operation) && node.tag !== 'select';
  const before = actsOnClick && await onNode(node, readClickCount);
  const result = await onNode(node, operation === 'fill' ? guardedFill : guardedMutation, [...args, labels], { isolated: true });
  if (actsOnClick && await onNode(node, readClickCount) !== before) throw Error('Click refused by capture guard');
  return result;
}

async function openPicker(node, opener) {
  if (!['keyOpen', 'keyClose'].includes(opener)) return call(node, opener === 'flyout button' ? 'open' : opener);
  if (!await call(node, opener)) throw Error('Keyboard opener requires a top-level combobox');
  const key = opener === 'keyOpen' ? 'ArrowDown' : 'Escape';
  const input = { key, code: key, windowsVirtualKeyCode: opener === 'keyOpen' ? 40 : 27 };
  await node.session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...input });
  await node.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

async function clickOwnedOption(node) {
  const before = await onNode(node, readClickCount);
  const point = await call(node, 'hitOption');
  if (!point) return false;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await node.session.send('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 });
  }
  if (await onNode(node, readClickCount) !== before) throw Error('Click refused by capture guard');
  return true;
}

// A supported country picker only renders the options near its scroll position.
function scrollCallingOptions(pickerId, toEnd) {
  if (!this.isConnected) return false;
  const picker = this.ownerDocument.getElementById(pickerId);
  const list = this.closest('[role=listbox]');
  if (!picker?.matches('[role=combobox][aria-expanded=true]') ||
      !/^Select country calling code:/i.test(picker.getAttribute('aria-label') ?? '') ||
      !list?.id || picker.getAttribute('aria-controls') !== list.id) return false;
  for (let node = this.parentElement; node && node !== list; node = node.parentElement) {
    if (!/^(auto|scroll)$/.test(getComputedStyle(node).overflowY) || node.scrollHeight <= node.clientHeight) continue;
    const before = node.scrollTop;
    node.scrollTo({ top: toEnd ? node.scrollHeight : before - node.clientHeight * 0.8, behavior: 'instant' });
    return [before, node.scrollTop];
  }
  return false;
}

function score(option, key, value, { family, company }) {
  const labels = [option.label, option.own].filter(Boolean);
  if (!(['country', 'state'].includes(key) && /^(?:yes|no)$/i.test(value))) {
    if (option.node.attrs.value) labels.push(option.node.attrs.value);
  }
  if (labels.some(label => word(label) === word(value))) return 3;
  if (labels.some(label => matches(key, value, label, family, company))) return 2;
  return labels.some(label => {
    const text = word(label);
    if (key === 'category') return text.replace(/ shipping available$/, '') === word(value);
    if (key === 'country') return text.replace(/\s*(?:\(\+?\d+\)|\+\d+)$/, '') === word(value);
    if (key === 'condition' && family === 'offline') return text.startsWith(word(value.replace(/^Used - /, '')) + ' ');
    return ['authorized', 'sponsor', 'relocate'].includes(key) &&
      new RegExp('^' + word(value) + '[,. ]').test(text);
  }) ? 1 : 0;
}

function best(options, key, value, entry) {
  const scored = options.map(option => [option, score(option, key, value, entry)]).filter(([, points]) => points)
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

function optionInGroup({ node, popup }, path) {
  for (let branch = node; branch.parent && branch.parent !== popup; branch = branch.parent) {
    const group = branch.parent;
    const headings = group.children.filter(child =>
      child.index < branch.index && child.visible && child.attrs.role !== 'option' && child.type === 1);
    const labels = [...headings.map(heading => textOf(heading)), group.attrs.role === 'group' && group.attrs['aria-label']];
    if (labels.some(label => {
      const parts = pathParts(label);
      return parts.length === path.length && parts.every((part, index) => word(part) === word(path[index]));
    })) return true;
  }
  return false;
}

function categoryReadBack(path, value) {
  const shown = pathParts(word(value));
  const expected = path.map(word);
  if (shown.length < 2 || shown[0] !== expected[0] || shown.at(-1) !== expected.at(-1)) return false;
  let at = 0;
  for (const part of expected) if (shown[at] === part) at++;
  return at === shown.length;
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
    if (key === 'value' && family === 'lever' && target.attrs.id === 'location-input' && kind === 'dropdown') key = 'location';
    if (family === 'greenhouse' && kind === 'dropdown') {
      if (target.attrs.id === 'candidate-location' &&
          (key === 'value' || key === 'city' && typeof value === 'string' && value.includes(','))) key = 'location';
      if (target.attrs.id === 'country') key = 'country';
    }
    const op = kind === 'choice' || kind === 'dropdown' ? 'choose' : kind === 'toggle' ? 'check' :
      kind === 'file' ? 'upload' : key === 'date' || target.attrs.type === 'date' ? 'date' : 'fill';
    const applied = op === 'check' ? typeof value === 'boolean' ? value : /^yes$/i.test(value) : value;
    await this.recordValue?.(applied);
    let proofTarget = target;
    let recipe;
    let filled;
    let sourceDetail;
    if (op === 'upload') {
      if (!['photo', 'resume'].includes(key) || basename(value) !== value) throw Error('Invalid upload');
      await call(target, 'validateUpload', value);
      let selected;
      if (this.entry.readAttachedFile) {
        const bytes = await this.entry.readAttachedFile(value).catch(() => undefined);
        if (!bytes?.length) throw Error('Select a nonempty file from the private approved-files directory.');
        selected = await selectAttachedFile(target, value, bytes);
      } else {
        const staged = this.entry.postingFiles?.get(value);
        const root = staged ? undefined : await realpath(fixtures);
        const path = staged?.path ?? join(root, value);
        if (await realpath(path) !== path) throw Error('Select an approved file.');
        selected = await selectDryFile(target, path);
      }
      const { events: fileEvents, ...file } = selected;
      const localSelection = Boolean(this.entry.readAttachedFile && (file.inputRetained || file.selectionObserved));
      const verified = file.state === 'selected-not-sent' || localSelection;
      return { op, onPage: file.files.map(item => item.name), verified, file, fileEvents,
        ...(localSelection && file.state === 'unproven' && { verification: 'local file selection' }) };
    } else if (op === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Expected a calendar date in YYYY-MM-DD');
      const widget = /flatpickr/.test(cssClass(target)) ? 'flatpickr' :
        /hasDatepicker/.test(cssClass(target)) ? 'jQuery UI' : 'native date';
      await call(target, 'date', value);
      recipe = this.remember(widget, 'setDate', 'calendar value');
    } else if (kind === 'choice') {
      let option = field.taskExactOption ? field.choices.find(choice => choice.label === value) : best(field.choices, key, value, this.entry);
      if (!option && key === 'source' && field.sourceDetail && typeof value === 'string' && !/^other$/i.test(value)) {
        option = best(field.choices, key, 'Other', this.entry);
        if (option) {
          sourceDetail = await call(field.sourceDetail, 'fill', value);
          if (!matches(key, value, sourceDetail, family, this.entry.company)) throw Error('Source details did not retain the answer');
        }
      }
      if (!option) throw Error('Radio option is missing or ambiguous');
      if (option.node.attrs.type === 'checkbox') await call(option.node, 'check', true);
      else await call(option.node, 'choose');
      proofTarget = option.node;
    } else if (kind === 'dropdown') {
      if (target.tag === 'select' && dropdownFamily(this.entry, field, controls) === 'native select') {
        if (field.taskExactOption && !field.options.includes(value)) throw Error('The answer is missing from the choices');
        const labels = [...variants(key, value, this.entry.company),
          ...field.options.filter(label => matches(key, value, label, family, this.entry.company))];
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
    const display = typeof onPage === 'string' && onPage.split('\n').map(clean);
    const pickerValue = kind === 'dropdown' && target.attrs.role === 'combobox' &&
      target.attrs['aria-expanded'] === 'false' && display?.length === 2 && word(display[0]) === word(field.label) ?
      display[1] : onPage;
    const proofKey = key === 'value' && /^price$/i.test(field.label) ? 'price' : key;
    const verified = recipe?.selectedPath ? categoryReadBack(recipe.selectedPath, pickerValue) &&
      (await this.refresh()).some(control => control.key === field.key && !control.expanded) :
      matches(proofKey, applied, pickerValue, family, this.entry.company) ||
      sourceDetail !== undefined && /^other$/i.test(onPage) ||
      key === 'city' && matches('location', cityLocation(applied, this.data), onPage, family);
    return { op, onPage: sourceDetail === undefined ? onPage : { option: onPage, detail: sourceDetail }, verified, recipe };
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

  async choose(field, key, value, controls, { listOnly = false } = {}) {
    const detected = dropdownFamily(this.entry, field, controls);
    const family = this.entry.family === 'greenhouse' && detected === 'react-select' ? 'Greenhouse' : detected;
    const previous = this.recipes.get(family);
    const started = performance.now();
    const readStart = this.optionReads?.().length ?? 0;
    const leverLocation = family === 'Lever' && field.node.attrs.id === 'location-input';
    const greenhouseLocation = family === 'Greenhouse' && field.node.attrs.id === 'candidate-location';
    const trace = { family, openOptions: 0, searches: [], timeoutMs: leverLocation || greenhouseLocation ? 1350 : 800, reads: [] };
    this.pickers.set(field.id, trace);
    const before = new Set(controls.filter(c => c.visible).map(c => c.key));
    const visibleMenus = new Set(controls.filter(c => c.visible && c.popup).map(c => c.popup.backend));
    const categoryDialog = field.node.attrs.role === 'combobox' && field.node.attrs['aria-expanded'] === 'false' &&
      word(field.label) === 'category';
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
      if (categoryDialog && visible.some(c => dropdownMenu(c.popup))) {
        const rows = visible.filter(c => allowedOpenedPickerRow(c, visibleMenus));
        return new Set(rows.map(c => c.popup.backend)).size === 1 ? rows : [];
      }
      const owned = visible.filter(c => owns(current, c));
      if (owned.length) return owned;
      const owner = current.find(c => c.key === field.key) ?? field;
      if (owner.node.attrs['aria-controls'] || owner.node.attrs['aria-owns']) return [];
      return new Set(visible.map(c => c.popup)).size === 1 ? visible : [];
    };
    const searchBox = current => current.find(c => (c.popup || /select2-search__field/.test(cssClass(c.node))) && c.visible &&
      !c.commit && !before.has(c.key) && c.node.frame === field.node.frame && c.node.tag === 'input' &&
      (c.node.attrs.type === 'search' || /select2-search__field|select__input/.test(cssClass(c.node))) &&
      (owns(current, c) || family === 'Select2' && /select2-search__field/.test(cssClass(c.node)))) ??
      current.find(c => c.key === field.key && c.node.tag === 'input' && !('readonly' in c.node.attrs));
    if (listOnly && leverLocation) return [];
    if (field.expanded) throw Error('Dropdown was already open');
    if (matches(key, value, await read(field.backing ?? field.node), this.entry.family, this.entry.company)) {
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
    if (!leverLocation && !options.length && opener !== 'keyOpen' &&
        current.find(c => c.key === field.key)?.node.attrs.role === 'combobox' &&
        current.find(c => c.key === field.key)?.expanded !== true) {
      opener = 'keyOpen';
      openerNode = current.find(c => c.key === field.key).node;
      await openPicker(openerNode, opener);
      current = await live();
      options = fresh(current);
    }
    if (listOnly) {
      const owner = current.find(c => c.key === field.key);
      if (options.length || owner?.expanded) {
        if (opener === 'keyOpen') await openPicker(owner?.node ?? openerNode, 'keyClose');
        else await openPicker(openerNode, opener);
      }
      return [...new Set(options.map(option => option.label))];
    }
    if (field.taskOptions && !samePickerOptions(field.taskOptions, options.map(option => option.label))) {
      throw Error('Saved answer choices differ from the visible choices');
    }
    trace.opener = opener;
    trace.openOptions = options.length;
    trace.openLabels = options.slice(0, key === 'source' ? 40 : 8).map(option => option.label);
    trace.visibleOptions = options.map(option => option.label);
    const wait = async (node, priorOptions) => {
      await onNode(node, waitForOptions, [trace.timeoutMs, priorOptions.length > 0,
        priorOptions.map(option => option.own).join('|')]);
      current = await live();
      options = fresh(current);
    };
    const categoryPath = key === 'category' || /^category$/i.test(clean(field.label)) ? pathParts(value) : [];
    const grouped = family !== 'Poshmark' && categoryPath.length > 1;
    const path = grouped ? [categoryPath.at(-1)] : key === 'category' && family === 'Poshmark' ? value.split(' > ') : [value];
    const completeLocation = key === 'city' && cityLocation(value, this.data);
    const match = (candidates, part) => field.taskExactOption ? candidates.find(option => option.label === part) :
      best(candidates, categoryDialog && candidates.some(c => dropdownMenu(c.popup)) ? 'category' : key, part, this.entry) ??
      (completeLocation ? best(candidates, 'location', completeLocation, this.entry) : undefined);
    const pick = (candidates, part) => grouped ? match(candidates, value) ??
      match(candidates.filter(option => optionInGroup(option, categoryPath.slice(0, -1))), part) : match(candidates, part);
    const searchFor = async (node, query) => {
      const geoPicker = leverLocation && ['city', 'location'].includes(key) || greenhouseLocation;
      const clear = geoPicker && await this.recordOptionQuery?.(query);
      try {
        await call(node, 'search', query, [], this.recordValue);
        await wait(node, options);
      } finally {
        if (clear) await clear();
      }
    };
    let recipe;
    for (const part of path) {
      let option = pick(options, part);
      const search = searchBox(current);
      if (search && (!option || family === 'Select2') && (key !== 'source' || !options.length)) {
        const searchValue = String(key === 'consent' ? variants(key, value)[1] ?? part : part);
        const prefix = leverLocation || greenhouseLocation ? searchValue.split(',')[0].trim() : searchValue.slice(0, 8).trimEnd();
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
      if (!option && grouped && search) {
        for (const query of new Set([value.slice(0, 8).trimEnd(), value])) {
          if (trace.searches.includes(query)) continue;
          trace.searches.push(query);
          await searchFor(search.node, query);
          option = pick(options, part);
          if (option) break;
        }
      }
      if (!option && this.nativePickerClicks && key === 'country' &&
          /^country-select-input-/.test(field.node.attrs.id ?? '') && options.length) {
        trace.scroll = [];
        for (let attempt = 0; attempt < 12 && options.length && !option; attempt++) {
          const moved = await onNode(options[0].node, scrollCallingOptions,
            [field.node.attrs.id, trace.scroll.length === 0], { isolated: true }).catch(() => false);
          if (moved) {
            if (moved[0] === moved[1] && trace.scroll.length) break;
            trace.scroll.push(moved);
          }
          await pause(75);
          current = await live();
          options = fresh(current);
          option = pick(options, part);
        }
      }
      trace.reads = this.optionReads?.().slice(readStart) ?? [];
      trace.arrival = trace.reads.some(read => read.method === 'GET') ? 'after-typing-get' :
        trace.reads.some(read => read.optionLookup) ? 'after-typing-blocked-post' :
        trace.openOptions ? 'on-open' : trace.searches.length && options.length ? 'after-typing-dom' : options.length ? 'on-open' : 'unobserved';
      trace.options = options.length;
      trace.labels = options.slice(0, 8).map(item => item.label);
      trace.visibleOptions = [...new Set([...trace.visibleOptions, ...options.map(item => item.label)])];
      trace.ms = Math.round(performance.now() - started);
      if (options.length) recipe = this.remember(option && dropdownMenu(option.popup) ? 'Facebook picker' : family,
        opener, optionStyle(option ?? options[0]), trace.searches.length > 0, trace.arrival);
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
      if (this.nativePickerClicks && part === path.at(-1) && !['Select2', 'Lever', 'Poshmark'].includes(family) &&
          !matches(key, value, await read(field.backing ?? field.node), this.entry.family, this.entry.company)) {
        current = await live();
        const liveOption = pick(fresh(current), part);
        if (liveOption?.key === option.key) trace.nativeClick = await clickOwnedOption(liveOption.node);
      }
      if (part !== path.at(-1)) {
        current = await live();
        options = fresh(current);
      }
    }
    return grouped ? { ...recipe, selectedPath: categoryPath } : recipe;
  }
}
