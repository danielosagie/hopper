import { clean, parents, textOf } from './observe.mjs';

const semantic = /(?:^|[-_\s])(price|condition|location|department|company|employment|currency|availability)(?:$|[-_\s])/i;
const heading = /^h[1-6]$/;
const price = /(?:US\s*)?[$£€]\s*-?\d[\d,.]*/u;
const normalize = label => clean(label).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function fact(label, node, text, value = text, attribute) {
  return { label, value, proof: {
    node: { backendNodeId: node.backend, frame: node.frame, tag: node.tag },
    text, attribute, attributeValue: attribute === 'href' ? node.attrs.href : attribute === 'value' ? String(value) : undefined,
  } };
}

function put(rows, field) {
  const key = normalize(field.label);
  if (!key || !String(field.value).trim()) return;
  const bucket = rows.get(key) ?? [];
  if (bucket.some(row => row.value === field.value)) return;
  bucket.push(field);
  rows.set(key, bucket);
}

function nodeFact(node) {
  const { attrs, tag } = node;
  const label = attrs.itemprop || attrs['data-label'] || attrs['data-vv-name'] ||
    semantic.exec([attrs.class, attrs.id, attrs['data-testid']].join(' '))?.[1] ||
    (heading.test(tag) || attrs.role === 'heading' ? 'heading ' + (tag.slice(1) || attrs['aria-level'] || 2) : '');
  let text = textOf(node, 8);
  if (!label || !text || text.length > 1000) return;
  if (normalize(label) === 'price') return fact(label, node, text, price.exec(text)?.[0] ?? text);
  if (semantic.test(label)) text = text.replace(new RegExp('^' + normalize(label).split(' ').join(' ') + '\\s*:\\s*', 'i'), '');
  return fact(label, node, textOf(node, 8), text);
}

function* descendants(node, depth) {
  if (!node || depth < 0) return;
  if (node.type === 1 && node.visible) yield node;
  for (const child of node.children) yield* descendants(child, depth - 1);
}

function listRow(action) {
  const node = action.node;
  const text = textOf(node, 8) || action.label;
  const row = new Map([
    ['title', fact('title', action.titleText ? action.titleNode : node, textOf(action.titleNode, 8) || text, action.titleText || text)],
    ['url', fact('url', node, text, action.href, 'href')],
  ]);
  const container = [...parents(node)].slice(1, 6).find(parent =>
    /^(li|article|tr|td)$/.test(parent.tag) || parent.attrs.role === 'listitem' ||
    /(?:^|\s)(?:posting|product-card|product-listing|listing-card|[\w-]*posting-card)(?:\s|$)/.test(parent.attrs.class ?? '')) ?? node;
  for (const child of descendants(container, 6)) {
    const field = nodeFact(child);
    const label = field && normalize(field.label);
    if (label && semantic.test(label) && !row.has(label)) row.set(label, field);
    if (action.route.startsWith('greenhouse/') && !row.has('location') && /(?:^|\s)body--metadata(?:\s|$)/.test(child.attrs.class ?? '')) {
      const text = textOf(child);
      if (text) row.set('location', fact('location', child, text));
    }
    if (child.children.some(n => n.type === 3 && n.visible) && !row.has('price')) {
      const text = textOf(child);
      const amount = price.exec(text)?.[0];
      if (amount) row.set('price', fact('price', child, text, amount));
    }
  }
  return row;
}

export function extractionView(compiled, observed, controls = []) {
  const rows = new Map();
  const documentTitle = observed.nodes.find(node => node.tag === 'title' && node.frameSlot === '0:0');
  const templateNodes = new Set([...compiled.templates.values()].flat().map(action => action.node));
  const nodes = compiled.nodes.filter(node => ![...parents(node)].some(parent => templateNodes.has(parent)));
  const primary = nodes.filter(node => ![...parents(node)].some(parent => /^(header|nav|footer|aside)$/.test(parent.tag)));
  for (const node of primary) {
    const field = nodeFact(node);
    if (field) put(rows, field);
    if (node.tag === 'dd') {
      const siblings = node.parent.children.filter(child => child.type === 1);
      const term = siblings[siblings.indexOf(node) - 1];
      if (term?.tag === 'dt') put(rows, fact(textOf(term), node, textOf(node)));
    }
  }
  if (documentTitle && compiled.view.title) put(rows, fact('document title', documentTitle, compiled.view.title));
  for (const control of controls) {
    if (control.visible && control.kind === 'file' && control.attribute) {
      const row = fact('file field', control.node, control.label);
      row.proof.name = control.node.attrs.name;
      put(rows, row);
      if ('required' in control.node.attrs || control.node.attrs['aria-required'] === 'true') {
        put(rows, { ...row, label: 'required file field' });
      }
    }
    if (!control.visible || control.commit || !['text', 'dropdown', 'toggle'].includes(control.kind) ||
        control.value == null || control.value === '') continue;
    const { label, node, value } = control;
    put(rows, fact(label, node, String(value), value, node.tag === 'label' ? undefined : 'value'));
  }
  for (const node of primary.filter(node => node.tag === 'p').slice(0, 8)) {
    const text = textOf(node, 8);
    if (text && text.length <= 1000) put(rows, fact('paragraph', node, text));
  }

  const lists = new Map();
  for (const actions of compiled.templates.values()) {
    const action = actions[0];
    if (!(action.listing || action.posting || actions.length >= 3)) continue;
    // Job and listing routes are already normalized by the page compiler.
    const base = [action.posting ? 'jobs' : action.listing ? 'listings' : 'links',
      action.posting || action.listing ? action.route : action.region, action.regionName ?? ''].join(' ');
    let key = base;
    for (let index = 2; lists.has(key); index++) key = base + ' ' + index;
    lists.set(key, actions.map(listRow));
  }
  return { rows, lists };
}
