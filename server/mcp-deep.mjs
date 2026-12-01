import { clean, parents } from '../src/observe.mjs';
import { buttonEffect } from '../src/button-effect.mjs';
import { onNode } from '../src/prove.mjs';

const click = /^(?:click|pointerdown|mousedown|touchstart)$/;
const control = node => node.visible && node.type === 1 && (node.events.some(event => click.test(event)) ||
  /^(input|textarea|select|button|a|summary|canvas)$/.test(node.tag) || 'role' in node.attrs || 'tabindex' in node.attrs ||
  node.style.cursor === 'pointer' && node.parent?.style?.cursor !== 'pointer');
const rawText = (node, depth = 5) => depth === 0 ? '' : node.type === 3 ? node.text :
  node.children.map(child => rawText(child, depth - 1)).join(' ');
const optionsWithin = function* (node) {
  if (node.tag === 'option' || ['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox'].includes(node.attrs.role)) {
    if (!('disabled' in node.attrs) && node.attrs['aria-disabled'] !== 'true') {
      const label = clean(node.attrs['aria-label'] || node.attrs.label || rawText(node));
      if (label) yield label.slice(0, 150);
    }
    return;
  }
  for (const child of node.children) yield* optionsWithin(child);
};
const cssEnabled = new WeakSet();

function readBody({ hitTests, selectors, discoverHover }) {
  const own = (value, key) => value && Object.getOwnPropertyDescriptor(value, key)?.value;
  const hover = new Set();
  const matches = new Map();
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  function scanRules(rules, depth = 0) {
    if (depth > 4 || hover.size >= 12) return;
    for (const rule of rules) {
      if (rule.cssRules) scanRules(rule.cssRules, depth + 1);
      if (!rule.selectorText?.includes(':hover')) continue;
      for (const selector of rule.selectorText.split(',')) {
        const head = selector.split(':hover', 1)[0].trim();
        if (!head || head.includes('(')) continue;
        try {
          for (const el of document.querySelectorAll(head)) {
            if (el !== document.body && visible(el)) hover.add(el);
            if (hover.size >= 12) return;
          }
        } catch {}
      }
    }
  }
  if (discoverHover) for (const sheet of document.styleSheets) {
    try { scanRules(sheet.cssRules); } catch {}
  }
  for (const [selector, source] of selectors) {
    try {
      for (const el of document.querySelectorAll(selector)) {
        if (visible(el)) matches.set(el, source);
        if (matches.size >= 60) break;
      }
    } catch {}
  }
  const rows = [];
  let seen = 0;
  const tests = new Set(hitTests);
  function visit(el, path) {
    if (++seen > 6000) return;
    if (rows.length >= 240) return;
    const props = Object.getOwnPropertyNames(el).find(key => key.startsWith('__reactProps$'));
    const attrs = own(el, props);
    const handler = ['onClick', 'onPointerDown', 'onMouseDown'].map(key => own(attrs, key)).find(value => typeof value === 'function');
    const source = handler ? Function.prototype.toString.call(handler).slice(0, 1800) : matches.get(el);
    let options;
    if (el.matches('[role=combobox],[role=listbox],[aria-haspopup],select,[aria-expanded="false"]')) {
      const key = Object.getOwnPropertyNames(el).find(name => name.startsWith('__reactFiber$'));
      let fiber = own(el, key);
      for (let level = 0; fiber && level < 12; level++, fiber = own(fiber, 'return')) {
        const props = own(fiber, 'memoizedProps');
        const list = own(props, 'options') ?? own(own(props, 'selectProps'), 'options');
        if (!Array.isArray(list)) continue;
        options = list.slice(0, 100).flatMap(item => {
          const label = typeof item === 'string' ? item : own(item, 'label');
          return typeof label === 'string' ? [label.slice(0, 150)] : [];
        });
        if (options.length) break;
      }
    }
    let covered;
    if (tests.has(path)) {
      const rect = el.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      covered = Boolean(hit && hit !== el && !el.contains(hit));
    }
    if (source || options?.length || covered || hover.has(el)) {
      rows.push({ path, source, options, covered, hover: hover.has(el) });
    }
    [...el.children].forEach((child, index) => visit(child, path + '/' + index));
  }
  visit(this, '');
  return rows;
}

function popupLabels() {
  const selector = '[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=menu] a,nav a[href],nav li';
  return [...document.querySelectorAll(selector)].flatMap(el => {
    if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') return [];
    const label = (el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\s+/g, ' ');
    return label ? [label.slice(0, 150)] : [];
  }).slice(0, 160);
}

async function delegates(document) {
  if (!document) return [];
  const session = document.session;
  const { object } = await session.send('DOM.resolveNode', { backendNodeId: document.backend });
  try {
    const result = await session.send('DOMDebugger.getEventListeners', { objectId: object.objectId });
    return result.listeners.filter(item => click.test(item.type)).flatMap(item => {
      const source = (item.originalHandler?.description ?? item.handler?.description ?? '').slice(0, 1800);
      return [...source.matchAll(/\.(?:closest|matches)\(\s*(["'])([^"'\n]{1,120})\1\s*\)/g)]
        .map(match => [match[2], source]);
    }).slice(0, 24);
  } finally {
    await session.send('Runtime.releaseObject', { objectId: object.objectId }).catch(() => {});
  }
}

async function hoverOptions(body, nodes, deadline) {
  if (!nodes.length || performance.now() >= deadline) return;
  const session = body.session;
  if (!cssEnabled.has(session)) {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    cssEnabled.add(session);
  }
  await session.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await session.send('DOM.pushNodesByBackendIdsToFrontend', { backendNodeIds: nodes.map(node => node.backend) });
  const prior = new Set(await onNode(body, popupLabels, [], { isolated: true }));
  for (const [index, nodeId] of nodeIds.entries()) {
    if (!nodeId || performance.now() >= deadline) continue;
    try {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
      const labels = await onNode(body, popupLabels, [], { isolated: true });
      const revealed = [...new Set(labels.filter(label => !prior.has(label)))];
      if (revealed.length) nodes[index].hoverOptions = revealed;
    } finally {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    }
  }
}

function overlaps(later, item) {
  if (later === item || !later.paint || later.paint <= item.paint ||
      later.style['pointer-events'] === 'none') return false;
  const [left, top, width, height] = item.box;
  const [x, y, w, h] = later.box;
  const cx = left + width / 2;
  const cy = top + height / 2;
  return cx >= x && cy >= y && cx <= x + w && cy <= y + h &&
    ![...parents(later)].includes(item) && ![...parents(item)].includes(later);
}

async function deepenFrame(nodes, deadline) {
  const body = nodes.find(node => node.tag === 'body');
  const document = nodes.find(node => node.type === 9);
  if (!body) return;
  const ids = new Map(nodes.filter(node => node.attrs.id).map(node => [node.attrs.id, node]));
  const paths = new Map();
  function index(node, path) {
    paths.set(path, node);
    node.children.filter(child => child.type === 1).forEach((child, offset) => index(child, path + '/' + offset));
  }
  index(body, '');
  const painted = nodes.filter(node => node.type === 1 && node.visible && Number.isFinite(node.paint));
  const hitTests = [...paths].filter(([, node]) => control(node) && painted.some(later => overlaps(later, node)))
    .map(([path]) => path).slice(0, 160);
  const selectors = await delegates(document).catch(() => []);
  const rows = await onNode(body, readBody, [{ hitTests, selectors, discoverHover: performance.now() < deadline }]).catch(() => []);
  const hover = [];
  for (const row of rows) {
    const node = paths.get(row.path);
    if (!node || !node.visible) continue;
    if (row.source) {
      node.events = [...new Set([...node.events, 'click'])];
      node.handlerSources = [...(node.handlerSources ?? []), row.source];
      node.delegatedClick = true;
    }
    if (row.options?.length) node.deepOptions = row.options;
    if (row.covered) node.covered = true;
    if (row.hover && hover.length < 4) hover.push(node);
  }
  await hoverOptions(body, hover, deadline).catch(() => {});
  for (const node of nodes.filter(control)) {
    const sources = [node.attrs.list, ...(node.attrs['aria-controls'] ?? '').split(/\s+/),
      ...(node.attrs['aria-owns'] ?? '').split(/\s+/)].map(id => ids.get(id)).filter(Boolean);
    const options = [...new Set([...sources.flatMap(node => [...optionsWithin(node)]), ...(node.deepOptions ?? [])])].slice(0, 100);
    if (options.length) node.deepOptions = options;
    if (node.events.some(event => click.test(event)) || ['button', 'summary', 'a'].includes(node.tag) ||
        ['button', 'tab', 'menuitem'].includes(node.attrs.role) || node.tag === 'input' && /^(?:submit|button|image)$/.test(node.attrs.type)) {
      node.effect = buttonEffect(node, ids);
    }
  }
}

export async function deepenView(observed) {
  const end = performance.now() + 700;
  const frames = new Map();
  for (const node of observed.nodes) {
    if (!frames.has(node.frame)) frames.set(node.frame, []);
    frames.get(node.frame).push(node);
  }
  for (const nodes of frames.values()) {
    if (performance.now() >= end) break;
    await deepenFrame(nodes, end);
  }
}
