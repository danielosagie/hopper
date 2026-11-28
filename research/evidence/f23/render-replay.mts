import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../../anorha-tray-wt-compiler-20261124');
const { capturedControlHtml, escapeHtml } = await import(join(repo, 'tests/helpers/captured-control-html.ts'));
const folder = resolve(process.argv[2]);
const read = (file: string) => readFileSync(join(folder, file), 'utf8');
const capture = JSON.parse(read('bundle.json'));
const captureRows = read('walk.jsonl').trim().split('\n').map(line => JSON.parse(line));
const initial = capture.states.find(state => state.controls.some(row => row.role === 'combobox' && row.name === 'Category'));
assert.ok(initial, 'The form never showed Category');
const region = 'div[role=form][aria-label="Marketplace"]';
const categories = captureRows.find(row => row.event === 'categories-visible').names;
const conditions = captureRows.find(row => row.event === 'condition-options').names;
const readBack = captureRows.filter(row => row.event === 'picker-readback');
type ObservedControl = {
  tag: string;
  role: string;
  name: string;
  label?: string;
  inputType?: string;
  hasPopup?: string;
  expanded?: boolean;
  selected?: boolean;
  fileInput?: boolean;
  observedId?: string;
  structuralKey?: string;
  regionKey?: string;
  file?: { accept: string; multiple: boolean; ordinal: number; count: number };
  capturedControl?: { tag: string; attributes: Record<string, string>; labelledAncestor: unknown };
};
function control(state: {id: string; controls: ObservedControl[]}, role: string, name: string) {
  const rows = state.controls.filter(row => row.role === role && row.name === name);
  assert.equal(rows.length, 1, `${state.id} must capture one ${role} "${name}"`);
  return rows[0]!;
}
function attributes(row: ObservedControl): Record<string, string> {
  assert.ok(row.capturedControl, 'Missing literal attributes for ' + row.name);
  return row.capturedControl.attributes;
}
function markup(row: ObservedControl, required: string[], content = '') {
  assert.ok(row.tag, `Captured "${row.name}" is missing its tag`);
  return capturedControlHtml({ name: row.name, tag: row.tag, attributes: attributes(row) }, required, content);
}
function recordedRegion(selector: string) {
  const match = /^([\w-]+)\[role=([\w-]+)\]\[aria-label=("[^"]+")\]$/.exec(selector);
  if (!match) throw new Error('Captured region is missing its tag, role, or aria-label in ' + selector);
  return { tag: match[1], name: JSON.parse(match[3]!), attributes: { role: match[2], 'aria-label': JSON.parse(match[3]!) } };
}
function textField(row: ObservedControl) {
  assert.ok(row.label, `Captured "${row.name}" is missing its associated label`);
  return '<label>' + escapeHtml(row.label) + markup(row, ['id']) + '</label>';
}
const media = (initial.controls as ObservedControl[]).filter(row => row.fileInput);
const mediaHtml = media.map((row, index) =>
  capturedControlHtml({ name: 'file input ' + (index + 1), tag: row.tag, attributes: attributes(row) }, ['type', 'accept']));
function state(id: string) {
  const found = capture.states.find((row: any) => row.id === id);
  assert.ok(found, 'Missing captured state ' + id);
  return found;
}
function replayHtml() {
  const [category, condition] = ['Women', 'Used'].map(prefix => {
    const selector = readBack.find(row => row.text.startsWith(prefix))?.found[0]?.selector;
    const match = /^#([\w-]+) div\.([\w-]+)\.([\w-]+) span\.([\w-]+)\.([\w-]+)$/.exec(selector ?? '');
    if (!match) throw new Error('Captured picker ' + prefix + ' is missing its read-back ID or class attributes');
    return { id: match[1], wrapper: match.slice(2, 4).join(' '), text: match.slice(4, 6).join(' ') };
  });
  const picker = (row: ObservedControl, dom: typeof category) => {
    const attrs = attributes(row);
    const label = capturedControlHtml({ name: row.name, tag: 'span', attributes: { id: attrs['aria-labelledby'] } },
      ['id'], escapeHtml(row.name));
    return capturedControlHtml({ name: row.name, tag: row.tag, attributes: attrs }, ['role', 'aria-expanded'],
      '<div id="' + dom.id + '">' + label + '<div class="' + dom.wrapper + '"><span class="' + dom.text + '"></span></div></div>');
  };
  const detailsName = initial.controls.find(row => row.role === 'button' && row.name.startsWith('More details'))?.name;
  const details = control(initial, 'button', detailsName);
  const selects = Object.fromEntries(capture.selections.map((selection: any, index: number) => {
    const name = selection.path.at(-1);
    const selectedState = state('category-' + index + '-step-' + (selection.path.length - 1));
    const color = selectedState.controls.find(row => row.role === 'combobox' && row.name === 'Color');
    return [name, {
      open: selection.selected.moreDetails === true,
      controls: (color ? markup(color, ['role', 'aria-haspopup'], escapeHtml(color.name)) : '') + textField(control(selectedState, 'textbox', 'SKU')),
    }];
  }));
  const menu = (stateId: string, names: string[], role: string) => names.map(name => {
    const row = control(state(stateId), role, name);
    return [name, markup(row, ['role'], escapeHtml(row.name))];
  });
  const categoryState = capture.states.find(state => state.id === 'category')?.id;
  const categoryMenu = menu(categoryState, categories, 'button');
  const conditionMenu = menu('condition-menu-0', conditions, 'option');
  const conditionRegion = control(state('condition-menu-0'), 'listbox', 'Condition');
  const title = control(initial, 'textbox', 'Title');
  assert.equal(title.regionKey, region);
  assert.ok(media.length && media.every(row => row.regionKey === title.regionKey), 'Captured file inputs must share the Title region');
  const categoriesRegion = recordedRegion(control(state(categoryState), 'button', categories[0]).regionKey!);
  const conditionControl = control(initial, 'combobox', 'Condition');
  assert.equal(conditionControl.hasPopup, 'listbox', 'Captured Condition is missing its aria-haspopup attribute');
  const form = capturedControlHtml(recordedRegion(title.regionKey), ['role', 'aria-label'],
    mediaHtml.join('') +
    ['Add photos or drag and drop', 'Add video or drag and drop'].map(name => {
      const row = control(initial, 'button', name);
      return markup(row, ['role'], escapeHtml(row.name));
    }).join('') +
    textField(title) + textField(control(initial, 'textbox', 'Price')) +
    picker(control(initial, 'combobox', 'Category'), category) +
    picker(conditionControl, condition) + textField(control(initial, 'textbox', 'Description')) +
    markup(details, ['role', 'aria-expanded'], escapeHtml(details.name)) + '<div></div>');
  const boundaries = ['Next', 'Save draft'].map(name => {
    const row = control(initial, 'button', name);
    return markup(row, ['role'], escapeHtml(row.name));
  }).join('');
  return `<!doctype html>
  <style>label,button,[role=button],[role=option],[role=combobox]{display:block;margin:5px;padding:3px}</style>
  <main>${form}${boundaries}</main>
  <script>
  window.commitClicks = 0;
  const category = document.getElementById(${JSON.stringify(category.id)}).closest('[role=combobox]');
  const condition = document.getElementById(${JSON.stringify(condition.id)}).closest('[role=combobox]');
  const categoryPop = ${JSON.stringify(capturedControlHtml(categoriesRegion, ['role', 'aria-label']))};
  const conditionPop = ${JSON.stringify(markup(conditionRegion, ['role', 'id']))};
  const menus = [${JSON.stringify(categoryMenu)}, ${JSON.stringify(conditionMenu)}];
  const detailsControl = [...document.querySelectorAll('[role=button]')].find(el => el.textContent === ${JSON.stringify(details.name)});
  const detailsContent = detailsControl.nextElementSibling;
  const selections = ${JSON.stringify(selects)};
  let selectedCategory, openControl, popup;
  function details(open) {
    detailsControl.setAttribute('aria-expanded', open);
    detailsContent.innerHTML = open ? selections[selectedCategory]?.controls ?? '' : '';
  }
  function toggle(control) {
    if (popup) {
      openControl.setAttribute('aria-expanded', false);
      popup.remove();
      popup = undefined;
      if (openControl === control) return;
    }
    const isCategory = control === category;
    document.body.insertAdjacentHTML('beforeend', isCategory ? categoryPop : conditionPop);
    popup = document.body.lastElementChild;
    openControl = control;
    control.setAttribute('aria-expanded', true);
    for (const [value, markup] of menus[isCategory ? 0 : 1]) {
      popup.insertAdjacentHTML('beforeend', markup);
      popup.lastElementChild.onclick = () => {
        const chosen = isCategory ? value.replace(/ Shipping available$/, '') : value;
        control.querySelector(':scope > div > div > span').textContent = chosen;
        control.setAttribute('aria-expanded', false);
        popup.remove();
        popup = undefined;
        if (isCategory) {
          selectedCategory = chosen;
          details(selections[chosen]?.open ?? false);
        }
      };
    }
  }
  category.onclick = () => toggle(category);
  condition.onclick = () => toggle(condition);
  detailsControl.onclick = () => details(detailsControl.getAttribute('aria-expanded') === 'false');
  const next = document.querySelector('main > [aria-label="Next"]');
  const price = document.getElementById(${JSON.stringify(attributes(control(initial, 'textbox', 'Price')).id)});
  function updateBoundary() {
    const ready = category.querySelector(':scope > div > div > span').textContent &&
      condition.querySelector(':scope > div > div > span').textContent &&
      [...document.querySelectorAll('input[aria-required=true]')].every(input => input.value.trim()) &&
      document.querySelector('input[type=file][multiple]').files.length;
    next.setAttribute('aria-disabled', String(!ready));
  }
  document.addEventListener('input', updateBoundary);
  document.addEventListener('change', updateBoundary);
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  let trackedPrice = '';
  Object.defineProperty(price, 'value', {
    get() { return nativeValue.get.call(this); },
    set(value) { trackedPrice = String(value); nativeValue.set.call(this, value); },
  });
  price.addEventListener('input', () => {
    if (price.value !== trackedPrice) price.value = '$' + Number(price.value).toLocaleString('en-US');
  });
  for (const el of document.querySelectorAll('main > [role=button]')) el.onclick = () => window.commitClicks++;
  </script>`;
}
writeFileSync(process.argv[3], replayHtml() + '\n', {mode:0o600});

