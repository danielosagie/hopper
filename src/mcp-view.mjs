import { clean, textOf } from './observe.mjs';
import { blockedControl, paginationLink, readUrl } from './navigation-guard.mjs';
import { continuationLabel } from '../extension/click-policy.js';
import { search } from './page-view.mjs';
import { refOf, targetName } from './mcp-targets.mjs';

const headings = /^h[1-6]$/;
const landmarks = new Set(['main', 'nav', 'article', 'aside', 'header', 'footer', 'section']);
const landmarkRoles = new Set(['main', 'navigation', 'region', 'banner', 'complementary', 'contentinfo', 'search']);
const prose = new Set(['p', 'blockquote', 'pre', 'dt', 'dd', 'figcaption', 'address', 'output', 'time']);
const buttons = new Set(['button', 'summary', 'tab', 'menuitem', 'option', 'treeitem']);
const label = node => clean(node.attrs['aria-label'] || textOf(node, 8) || node.attrs.title || node.attrs.alt);
const clip = (text, limit) => text.length > limit ? text.slice(0, limit - 1) + '…' : text;
const parent = (node, predicate) => {
  for (let current = node.parent; current; current = current.parent) if (predicate(current)) return current;
};

export function mcpView(observed, controls, url, title, { detail = 'normal', focus } = {}) {
  const limits = {
    brief: { length: 420, lines: 12, text: 72, rows: 2, list: 2 },
    normal: { length: 1050, lines: 26, text: 110, rows: 4, list: 4 },
    full: { length: 13500, lines: 220, text: 850, rows: 60, list: 50 },
  }[detail];
  const nodes = new Map(observed.nodes.filter(n => n.visible && n.type === 1).map(n => [refOf(n), n]));
  const fields = new Map(controls.filter(c => c.visible && c.kind !== 'link').map(c => [c.node, c]));
  const fieldIds = new Set([...fields.keys()].map(node => node.attrs.id).filter(Boolean));
  const fieldLabels = new Set([...fields.keys()].map(node => parent(node, part => part.tag === 'label')));
  const visibleOptions = new Set([...fields.values()].filter(field => field.node.attrs.role === 'option').map(field => targetName(field.label)));
  const entries = new Map();
  const rows = new Map();
  const lists = new Map();
  const itemLinks = new Map();
  const pageUrl = new URL(url);
  const tableOf = node => parent(node, n => n.tag === 'table' || n.attrs.role === 'table');
  const listOf = node => parent(node, n => ['ul', 'ol'].includes(n.tag) || n.attrs.role === 'list');

  for (const [ref, node] of nodes) {
    const { tag, attrs } = node;
    if (entries.get(ref)?.kind === 'cell') continue;
    if (tag === 'label' && (fieldLabels.has(node) || fieldIds.has(attrs.for))) continue;
    const role = attrs.role;
    const field = fields.get(node);
    const text = () => label(node);
    let entry;
    if (field) {
      const value = field.kind === 'password' ? undefined : field.value;
      const required = 'required' in attrs || attrs['aria-required'] === 'true';
      const options = (field.options?.length ? field.options : node.deepOptions)?.map(option =>
        typeof option === 'string' ? option : option.label ?? option.value).filter(option =>
        option && (!field.expanded || !visibleOptions.has(targetName(option))));
      const continuation = field.kind === 'button' && continuationLabel.test(field.own || field.label);
      const adjustment = ['button', 'input'].includes(tag) && attrs.type === 'button' &&
        !blockedControl(field.own || field.label, attrs, true);
      entry = { kind: 'control', controlKind: field.kind, label: field.label, group: field.group,
        nearby: field.nearbyText, required, text: [(continuation ? 'step ' : field.commit && !adjustment ? 'guarded ' : '') + field.kind, field.label,
        search(node, pageUrl) ? '[GET search]' : '',
        field.kind === 'file' && required ? '(required)' : '',
        value !== undefined && value !== '' ? '= ' + String(value) : '', options?.length ? '[' + options.slice(0, 12).join(', ') + ']' : ''].filter(Boolean).join(' ') };
    } else if (tag === 'a' && attrs.href) {
      let href;
      try { href = new URL(attrs.href, node.documentURL || url); } catch {}
      const target = href && readUrl(href.href);
      const display = href && ['http:', 'https:'].includes(href.protocol) && !href.username && !href.password ? href.href : undefined;
      if (text() || display) {
        const pagination = paginationLink(text(), attrs, display, url);
        entry = { kind: 'link', text: text(), href: display, pagination,
          guarded: !target || 'download' in attrs || !pagination && blockedControl(text(), attrs) };
        const item = parent(node, n => n.tag === 'li' || n.attrs.role === 'listitem');
        if (item && listOf(item)) {
          if (!itemLinks.has(item)) itemLinks.set(item, []);
          itemLinks.get(item).push(ref);
        }
      }
    } else if (headings.test(tag) || role === 'heading') {
      entry = { kind: 'heading', text: text(), prefix: headings.test(tag) ? tag : 'heading' };
    } else if (tag === 'table' || role === 'table') {
      entry = { kind: 'table', text: attrs['aria-label'] || textOf(node.children.find(n => n.tag === 'caption')) };
    } else if (tag === 'tr' || role === 'row') {
      const table = tableOf(node);
      const cells = node.children.filter(n => n.visible && (['th', 'td'].includes(n.tag) ||
        ['cell', 'rowheader', 'columnheader'].includes(n.attrs.role)));
      if (table && cells.length) {
        const tableRef = refOf(table);
        if (!rows.has(tableRef)) rows.set(tableRef, []);
        const values = cells.map(cell => {
          const ref = refOf(cell);
          const text = label(cell);
          entries.set(ref, { kind: 'cell', node: cell, text });
          return { ref, text };
        });
        rows.get(tableRef).push({ ref, cells: values });
        continue;
      }
    } else if (['ul', 'ol'].includes(tag) || role === 'list') {
      entry = { kind: 'list', text: attrs['aria-label'] || '' };
    } else if (tag === 'li' || role === 'listitem') {
      const list = listOf(node);
      if (list) {
        const listRef = refOf(list);
        if (!lists.has(listRef)) lists.set(listRef, []);
        lists.get(listRef).push({ ref, node });
        continue;
      }
    } else if (landmarks.has(tag) || landmarkRoles.has(role)) {
      entry = { kind: 'landmark', text: attrs['aria-label'] || (node.hoverOptions?.length ? text() : ''), prefix: role || tag };
    } else if (buttons.has(tag) || buttons.has(role) || node.delegatedClick || node.hoverOptions?.length) {
      entry = { kind: 'button', text: text(), prefix: role || (buttons.has(tag) ? tag : 'button') };
    } else if (tag === 'canvas') {
      entry = { kind: 'canvas', text: text(), prefix: 'canvas' };
    } else if (prose.has(tag) && !parent(node, n => prose.has(n.tag) || headings.test(n.tag))) {
      entry = { kind: 'prose', text: text() };
    } else if (!parent(node, n => prose.has(n.tag) || headings.test(n.tag) || ['a', 'button', 'label', 'td', 'th', 'li'].includes(n.tag)) &&
      node.children.some(child => child.type === 3 && child.visible && clean(child.text))) {
      entry = { kind: 'prose', text: clean(node.children.filter(child => child.type === 3 && child.visible)
        .map(child => child.renderedText || child.text).join(' ')) };
    }
    if (entry && (entry.text || ['link', 'table', 'list', 'landmark', 'canvas'].includes(entry.kind))) {
      const labels = [node.covered && '[covered]', node.effect && '[' + node.effect + ']',
        node.hoverOptions?.length && '[hover: ' + node.hoverOptions.slice(0, 10).join(', ') + ']'].filter(Boolean);
      entries.set(ref, { ...entry, node, covered: node.covered, effect: node.effect,
        ...(labels.length && { annotations: labels.join(' ') }) });
    }
  }

  const read = ref => {
    const node = nodes.get(ref);
    if (!node) throw Error('Reference is unavailable. Refresh the page view.');
    if (rows.has(ref)) return { ref, rows: rows.get(ref) };
    const row = rows.get(refOf(tableOf(node) ?? node))?.find(row => row.ref === ref);
    if (row) return row;
    const entry = entries.get(ref);
    if (entry?.kind === 'control') return { ref, label: entry.label,
      ...(node.attrs.type && { type: node.attrs.type }),
      required: entry.required };
    return { ref, text: textOf(node, 120), ...(entry?.href && { href: entry.href }) };
  };

  function line(ref, entry) {
    const frame = entry.node.frameSlot && entry.node.frameSlot !== '0:0' ? '[iframe] ' : '';
    return ref + ' ' + frame + (entry.prefix ? entry.prefix + ' ' : '') + clip(entry.text, limits.text) +
      (entry.href ? ' → ' + clip(entry.href.startsWith(pageUrl.origin + '/') ?
        entry.href.slice(pageUrl.origin.length) : entry.href, limits.text) : '') + (entry.guarded ? ' [guarded]' : '') +
      (entry.annotations ? ' ' + clip(entry.annotations, limits.text) : '');
  }
  function render(ref, entry) {
    if (entry.kind === 'table') {
      const all = rows.get(ref) ?? [];
      const header = row => parent(nodes.get(row.ref), node => node.tag === 'thead') || row.cells.every(({ ref }) => {
        const node = nodes.get(ref);
        return node.attrs.role === 'columnheader' || node.tag === 'th' && node.attrs.scope !== 'row' && node.attrs.role !== 'rowheader';
      });
      const data = all.filter(row => !header(row));
      const more = data.length - limits.rows;
      const shown = new Set(data.slice(0, limits.rows));
      return [ref + ' table ' + data.length + ' rows' + (entry.text ? ' ' + clip(entry.text, limits.text) : '') +
        (more > 0 ? ' [' + more + (more === 1 ? ' more row.' : ' more rows.') + ' Use read(ref) or detail full.]' : ''),
        ...all.filter(row => header(row) || shown.has(row)).map(row =>
          row.ref + ' ' + row.cells.map(cell => clip(cell.text, limits.text)).join(' | '))];
    }
    if (entry.kind === 'list') {
      const all = lists.get(ref) ?? [];
      const sortable = all.some(({ node }) => [node, ...node.children, ...node.children.flatMap(child => child.children)]
        .some(part => part.visible && part.attrs['aria-roledescription'] === 'sortable'));
      return [ref + ' list ' + all.length + ' × [item' + (all.some(({ node }) => itemLinks.has(node)) ? ', link' : '') + ']' +
        (sortable ? ' [sortable]' : ''),
        ...all.slice(0, limits.list).map(({ ref: itemRef, node }) => {
          const links = (itemLinks.get(node) ?? []).map(id => [id, entries.get(id)]);
          return links.length ? links.map(([id, item]) => line(id, item)) : [itemRef + ' ' + clip(label(node), limits.text)];
        }).flat()];
    }
    return [line(ref, entry)];
  }
  const included = ([, entry]) => !parent(entry.node, node => node.tag === 'li' || node.attrs.role === 'listitem') ||
    !['link', 'prose'].includes(entry.kind) || !listOf(entry.node);
  const ranked = [...entries].filter(row => row[1].kind !== 'cell' && included(row));
  const priorities = { heading: 0, control: 1, button: 2, canvas: 2, table: 3, prose: 4, link: 3, list: 4, landmark: 7 };
  function priority([ref, entry]) {
    const pagination = entry.pagination ||
      lists.get(ref)?.some(({ node }) => itemLinks.get(node)?.some(id => entries.get(id)?.pagination));
    return pagination ? 1 : priorities[entry.kind];
  }
  const choices = (detail === 'full' ? ranked : ranked.toSorted((a, b) => priority(a) - priority(b)));
  const display = new Map();
  let size = 0;
  let count = 0;
  for (const [ref, entry] of choices) {
    const lines = render(ref, entry);
    if (size + lines.join('\n').length > limits.length || count + lines.length > limits.lines) continue;
    display.set(ref, lines);
    size += lines.join('\n').length + 1;
    count += lines.length;
  }
  const allLines = ranked.flatMap(([ref]) => display.get(ref) ?? []);
  if (display.size < ranked.length) allLines.push('Use focus or full detail for more.');
  function focused(value) {
    if (/^n\d+$/.test(value)) return read(value);
    const query = clean(value).toLowerCase();
    const match = [...entries].filter(([, entry]) => (entry.label ?? entry.text).toLowerCase().includes(query));
    return { matches: match.slice(0, 12).map(([ref, entry]) => ({ ref, text: clip(entry.text, 220),
      ...(entry.href && { href: entry.href, guarded: entry.guarded }) })), remaining: Math.max(0, match.length - 12) };
  }
  if (focus !== undefined) {
    allLines.splice(0, allLines.length, JSON.stringify(focused(focus)));
  }
  const text = [(title && title !== url ? title + ' · ' : '') + url, ...allLines].join('\n');
  const changed = prior => {
    if (prior.url !== url) return allLines.join('\n');
    const changes = [];
    let size = 0;
    for (const [ref, entry] of display) {
      const text = entry.join('\n');
      if (text === prior.region(ref)?.join('\n')) continue;
      size += text.length + 1;
      if (size > limits.length) break;
      changes.push(text);
    }
    return changes.join('\n');
  };
  const region = ref => entries.has(ref) ? display.get(ref) ?? render(ref, entries.get(ref)) : undefined;
  return { text, nodes, entries, read, focused, changed, region, url, title };
}

export function mcpDiff(before, after, { snapshot = false } = {}) {
  const lines = [];
  const maxAdded = snapshot ? 40 : 9;
  const maxLines = snapshot ? 52 : 12;
  const priority = entry => ['control', 'button', 'heading', 'table'].includes(entry.kind) ? 0 : 1;
  const entries = snapshot ? [...after.entries].sort(([, a], [, b]) => priority(a) - priority(b)) : after.entries;
  if (before.url !== after.url) lines.push(after.url);
  for (const [ref, entry] of entries) {
    const prior = before.entries.get(ref);
    const collection = prior?.kind === entry.kind && (entry.kind === 'list' || entry.kind === 'table');
    const region = collection && after.region(ref);
    if (region && region.join('\n') !== before.region(ref).join('\n')) {
      const visible = region.slice(0, maxAdded - lines.length);
      lines.push(...visible.map(line => '+ ' + clip(line, 200)));
    } else if (!prior || prior.text !== entry.text || prior.href !== entry.href || prior.annotations !== entry.annotations) {
      lines.push('+ ' + ref + ' ' + clip(entry.text || entry.kind, 120) + (entry.href ? ' → ' + clip(entry.href, 150) : '') +
        (entry.annotations ? ' ' + clip(entry.annotations, 120) : ''));
    }
    if (lines.length >= maxAdded) break;
  }
  for (const [ref, entry] of before.entries) {
    if (lines.length >= maxLines) break;
    if (!after.entries.has(ref)) lines.push('- ' + ref + ' ' + clip(entry.text || entry.kind, 90));
  }
  return lines.join('\n');
}
