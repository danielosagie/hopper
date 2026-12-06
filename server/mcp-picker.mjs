import { clean, parents, textOf } from '../src/observe.mjs';
import { refOf, targetName } from '../src/mcp-targets.mjs';

const roles = new Set(['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox']);
const openers = new Set(['combobox', 'listbox']);
const legacy = new Set(['lever', 'greenhouse', 'ashby']);

export function customPicker(field, family) {
  if (!field || field.kind !== 'dropdown') return false;
  const { attrs, tag } = field.node;
  return !legacy.has(family) && tag !== 'select' && !attrs.list &&
    (openers.has(attrs.role) || ['listbox', 'menu'].includes(attrs['aria-haspopup']));
}

function popup(node) {
  return node.attrs.role === 'listbox' || node.attrs.role === 'menu' ||
    /(?:^|\s)[^\s]*select-dropdown(?:\s|$)/.test(node.attrs.class ?? '');
}

function optionValue(node) {
  const label = node.attrs['aria-label'] || textOf(node) || node.attrs.title;
  return { node, label: clean(label), value: node.attrs['data-value'] ?? node.attrs.value };
}

function pickerOptions(observed, owner, before) {
  const nodes = observed.nodes.filter(node => node.frame === owner.frame);
  const ids = new Set([owner.attrs['aria-controls'], owner.attrs['aria-owns']].filter(Boolean).join(' ').split(/\s+/).filter(Boolean));
  const controlled = nodes.filter(node => ids.has(node.attrs.id));
  const roots = new Set(controlled.flatMap(node => {
    if (node.visible) return [node];
    // Some virtual lists use a clipped ARIA listbox next to the real rows in the same popup.
    const container = [...parents(node.parent)].find(popup);
    return container ? [container] : [node];
  }));
  const rows = nodes.filter(node => node.visible && node.type === 1 && !('disabled' in node.attrs) &&
    node.attrs['aria-disabled'] !== 'true' && (roles.has(node.attrs.role) ||
      /(?:^|\s)[^\s]*select-item-option(?:\s|$)/.test(node.attrs.class ?? '')));
  const owned = rows.filter(node => [...parents(node)].some(ancestor => ancestor === owner || roots.has(ancestor)));
  if (owned.length || ids.size) return owned.map(optionValue);
  const candidates = rows.map(node => ({ node, root: [...parents(node.parent)].find(popup) }))
    .filter(({ root }) => root && !before.has(root.backend));
  return new Set(candidates.map(({ root }) => root)).size === 1 ? candidates.map(({ node }) => optionValue(node)) : [];
}

const isSelected = node => node.attrs['aria-selected'] === 'true' || node.attrs['aria-checked'] === 'true';

export async function choosePicker({ browser, field, value, controls, observed, refresh, explainCover }) {
  if (typeof value !== 'string' || !value.trim() || value.length > 300) throw Error('Provide one visible option label of up to 300 characters.');
  const wanted = targetName(value);
  const id = field.id;
  const live = () => controls().find(control => control.id === id && control.visible);
  const owner = () => live()?.node;
  const before = new Set(observed().nodes.filter(node => node.visible && node.frame === field.node.frame && popup(node)).map(node => node.backend));
  const options = () => owner() ? pickerOptions(observed(), owner(), before) : [];
  const read = async ({ allowInput = false } = {}) => {
    const node = owner();
    if (!node) return [];
    const selected = options().filter(option => isSelected(option.node)).map(option => option.label);
    return [...new Set([...selected, ...await browser.pickerValues(node, allowInput)])];
  };
  const initial = await read();
  const matches = candidates => candidates.find(actual => targetName(actual) === wanted);
  if (matches(initial)) return { verified: true, onPage: matches(initial), alreadyPresent: true };
  const opened = () => options().length > 0 || owner()?.attrs['aria-expanded'] === 'true';
  if (!opened() && field.node.attrs.role !== 'listbox') {
    const proof = await browser.primitive({ op: 'click' }, field.node, explainCover);
    if (proof.verified === false) return proof;
    await browser.settle();
    await refresh();
  }
  const matching = () => options().filter(option => [option.label, option.value].some(name => targetName(name) === wanted));
  if (!matching().length && owner()?.tag === 'input' && owner().attrs.role === 'combobox' &&
      /^(?:list|both)$/.test(owner().attrs['aria-autocomplete'] ?? '')) {
    await browser.searchPicker(owner(), value);
    await browser.settle();
    await refresh();
  }
  const candidates = matching();
  if (candidates.length !== 1) {
    const shown = (candidates.length ? candidates : options()).slice(0, 6)
      .map(option => refOf(option.node) + ' ' + option.label.slice(0, 45));
    const error = candidates.length ? 'Several options match' : 'Option unavailable';
    throw Error(error + '. ' + (shown.length ? 'Use a listed option label or click its ref: ' + shown.join(' | ') :
      'Open the dropdown and use hopper_snapshot to check its options.'));
  }
  const [option] = candidates;
  const action = await browser.primitive({ op: 'click' }, option.node, explainCover);
  if (action.verified === false) return action;
  await browser.settle();
  await refresh();
  const actual = await read({ allowInput: !opened() });
  const onPage = actual.find(name => targetName(name) === targetName(option.label) || targetName(name) === wanted);
  return { verified: onPage !== undefined, onPage: onPage ?? actual[0],
    ...(onPage === undefined && { error: 'The selected value could not be read back. Inspect the dropdown with hopper_snapshot.' }) };
}
