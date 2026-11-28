import { createHash } from 'node:crypto';
import { clean, parents, textOf } from './observe.mjs';
import { infer } from './infer.mjs';
import { applicationLink, blockedControl, readUrl } from './navigation-guard.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const heading = /^(h[1-3])$/;
const pricePattern = /(?:US\s*)?[$£€]\s*\d[\d,.]*/u;
const searchNames = /^(?:q|s|query|search|searchterm|keyword|keywords|_nkw)$/i;
const ats = new Set(['greenhouse', 'lever', 'ashby']);
const visibleLabel = node => clean(node.attrs['aria-label'] || textOf(node, 8) ||
  node.attrs.title || node.attrs.alt || node.attrs.placeholder).slice(0, 120);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

export function hostFamily(url) {
  const host = url.hostname;
  if (/^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/.test(host)) return 'greenhouse';
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(host)) return 'lever';
  if (host === 'jobs.ashbyhq.com') return 'ashby';
  if (/(^|\.)craigslist\.org$/.test(host)) return 'craigslist';
  if (/(^|\.)ebay\.[a-z.]+$/.test(host)) return 'ebay';
  return host;
}

function urlShape(url, family) {
  if (family === 'www.ecrater.com' && /^\/p\/\d+\//.test(url.pathname)) return '/p/:listing';
  if (family === 'www.bonanza.com' && /^\/listings\/.+\/\d+/.test(url.pathname)) return '/listings/:listing';
  if (family === 'ebay' && /^\/itm\//.test(url.pathname)) return '/itm/:listing';
  if (family === 'craigslist' && /\/\d+\.html$/.test(url.pathname)) return '/:area/:category/d/:listing';
  if (/^\/(?:item|product|listing)\/[^/]+/.test(url.pathname) && !ats.has(family)) {
    return url.pathname.split('/').slice(0, 2).join('/') + '/:listing';
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (ats.has(family) && parts.length && parts[0] !== 'embed') parts[0] = ':company';
  const path = '/' + parts.map(part => uuid.test(part) || /^\d{2,}(?:\.html)?$/.test(part) ? ':id' : part).join('/');
  const keys = [...new Set([...url.searchParams.keys()].filter(key => searchNames.test(key) || /^(?:for|token|page)$/.test(key)))].sort();
  return path + (keys.length ? '?' + keys.join('&') : '');
}

export function search(node, url) {
  const a = node.attrs;
  if (node.tag !== 'input' || !a.name || 'disabled' in a ||
      !['', 'text', 'search'].includes(a.type?.toLowerCase() ?? '')) return;
  const chain = [...parents(node)];
  const form = chain.find(n => n.tag === 'form');
  if (!(a.type === 'search' || a.role === 'searchbox' || searchNames.test(a.name) ||
      chain.some(n => n.attrs.role === 'search') || /search/i.test(a.placeholder ?? ''))) return;
  const destination = form && readUrl(form.attrs.action || url.href, node.documentURL || url.href);
  if (destination && (form.attrs.method ?? 'get').toLowerCase() === 'get') {
    return { op: 'search', label: visibleLabel(node) || 'Search', route: urlShape(destination, hostFamily(destination)), name: a.name };
  }
}

function postingHeading(node, depth = 4) {
  if (depth < 0) return;
  if (/^h[1-6]$/.test(node.tag) || node.attrs.role === 'heading') return node;
  for (const child of node.children) {
    const found = postingHeading(child, depth - 1);
    if (found) return found;
  }
}

function postingTitle(node, family) {
  const heading = postingHeading(node);
  if (heading) return { titleNode: heading, titleText: textOf(heading, 8) };
  if (family === 'greenhouse') {
    const label = node.children.find(child => child.tag === 'p' &&
      /(?:^|\s)body--medium(?:\s|$)/.test(child.attrs.class ?? ''));
    if (label) return { titleNode: label,
      titleText: clean(label.children.filter(child => child.type === 3).map(child => textOf(child)).join(' ')) || textOf(label, 8) };
  }
}

function link(node, url) {
  const a = node.attrs;
  if (node.tag !== 'a' || !a.href || a.href === '#' || 'download' in a) return;
  const target = readUrl(a.href, node.documentURL || url.href);
  if (!target || url.href === target.href) return;
  const label = visibleLabel(node);
  if (!label) return;
  const application = applicationLink(target);
  if (blockedControl(label, a) && !(application && /^apply(?: (?:now|for this (?:role|job|position)))?$/i.test(label))) return;
  const family = hostFamily(target);
  const route = family + urlShape(target, family);
  const posting = ats.has(family) && /\/(?:jobs\/)?\d+\/?$|\/[0-9a-f-]{36}\/?$/i.test(target.pathname);
  const title = posting ? postingTitle(node, family) : undefined;
  const listing = (family === 'www.ecrater.com' && /^\/p\/\d+\//.test(target.pathname)) ||
    (family === 'www.bonanza.com' && /^\/listings\/.+\/\d+/.test(target.pathname)) || /\/itm\/|\/\d+\.html$|\/item\/|\/listing\/|\/product\/|\/buysell\/\d+\/?$/i.test(target.pathname);
  const pagination = /^(?:prev(?:ious)?|older|newer|page\s*\d+|\d+)$/i.test(label) ||
    /\b(?:next|prev)\b/i.test(a.rel ?? '');
  return { op: 'link', label: title?.titleText.slice(0, 120) || label,
    ...title, route, href: target.href, application, posting, listing, pagination };
}

function menu(node) {
  const a = node.attrs;
  if (node.tag !== 'summary' && !['tab', 'menuitem'].includes(a.role) &&
      !(node.tag === 'button' && (a['aria-controls'] || 'aria-expanded' in a || a['aria-haspopup'] === 'menu'))) return;
  if ([...parents(node)].some(x => x.tag === 'form') || a.form || a.disabled !== undefined ||
      node.tag === 'a' && a.href && a.href !== '#') return;
  const label = visibleLabel(node);
  if (!label || blockedControl(label, a)) return;
  return { op: 'menu', label, route: a.role ?? node.tag, expanded: a['aria-expanded'] === 'true' };
}

function rowPrice(node) {
  const row = [...parents(node)].slice(1, 8).find(n => ['li', 'article', 'td', 'tr'].includes(n.tag) ||
    n.attrs.role === 'listitem' || /(?:^|\s)(?:product-card|product-listing|listing-card)(?:\s|$)/.test(n.attrs.class ?? ''));
  return row && pricePattern.exec(textOf(row, 10))?.[0];
}

function compact(action) {
  const { id, label, op, href, price, pagination } = action;
  return { id, label, op, href, price, pagination: pagination || undefined };
}

export function compilePage(observed, rawUrl, term) {
  const url = new URL(rawUrl);
  const family = hostFamily(url);
  const nodes = observed.nodes.filter(n => n.visible && n.type === 1 && n.docIndex === 0 && n.frameSlot === '0:0');
  const heads = nodes.filter(n => heading.test(n.tag) || n.attrs.role === 'heading').map(visibleLabel).filter(Boolean);
  const title = clean(observed.nodes.find(n => n.tag === 'title')?.children[0]?.text).slice(0, 180);
  const actions = [];
  const groups = new Map();
  const seen = new Set();
  const blockedPagination = [];
  for (const node of nodes) {
    const action = search(node, url) ?? link(node, url) ?? menu(node);
    if (!action) {
      if (node.tag !== 'a') continue;
      const label = visibleLabel(node);
      if (/\b(?:next|prev)\b/i.test(node.attrs.rel ?? '') ||
        /^(?:next|previous)(?: page)?$/i.test(label)) blockedPagination.push(label);
      continue;
    }
    const duplicate = action.href && action.href + '\n' + action.label;
    if (duplicate && seen.has(duplicate)) continue;
    if (duplicate) seen.add(duplicate);
    const outer = [...parents(node)].find(n => ['nav', 'header', 'footer', 'aside', 'main'].includes(n.tag) ||
      ['navigation', 'main', 'banner', 'contentinfo'].includes(n.attrs.role));
    const region = outer ? outer.attrs.role ?? outer.tag : 'page';
    const regionName = outer?.attrs['aria-label'];
    const container = [...parents(node)].find(n => ['li', 'article', 'tr'].includes(n.tag) || n.attrs.role === 'listitem');
    const signature = action.posting || action.listing ? action.route :
      container && action.op === 'link' && !action.pagination && !action.application ?
        [container.parent?.backend, action.route.split('/').slice(0, 3).join('/')].join(':') : null;
    Object.assign(action, { node, region, regionName, id: actions.length + 1 });
    actions.push(action);
    if (signature) {
      action.price = action.listing ? rowPrice(node) : undefined;
      if (!groups.has(signature)) groups.set(signature, []);
      groups.get(signature).push(action);
    }
  }
  const groupsShown = [];
  const grouped = new Set();
  for (const [key, rows] of groups) {
    if (rows.length < 3) continue;
    rows.forEach(row => grouped.add(row.id));
    const match = term && rows.find(row => row.label.toLowerCase().includes(term.toLowerCase()));
    const shown = [...new Set([...rows.slice(0, 4), ...(match ? [match] : [])])];
    groupsShown.push({ key, rows, shown });
  }
  const path = urlShape(url, family);
  const fields = nodes.filter(n => /^(?:input|textarea|select)$/.test(n.tag) &&
    !/^(?:password|hidden|submit|button|search|image|reset)$/.test(n.attrs.type ?? '') && !search(n, url) &&
    !('disabled' in n.attrs) && !('readonly' in n.attrs));
  const hasApplication = fields.some(n => n.attrs.type === 'file' || n.attrs.type === 'email') &&
    fields.some(n => /first|last|resume/i.test([n.attrs.name, n.attrs.id, n.attrs.autocomplete].join(' ')));
  const listingPage = /\/(?:itm|:listing)(?:\/|$)|\/(?:item|product|listing)\/(?:[^/]+)\/?$/.test(path);
  const jobPage = ats.has(family) && /(?:\/jobs\/|\/:id$)/.test(path);
  const structural = hasApplication ? 'application' :
    applicationLink(url) ? 'application shell' :
    jobPage ? 'job posting' :
    actions.some(a => a.posting) && ats.has(family) ? 'job board' :
    listingPage ? 'listing' : actions.some(a => a.listing) ? 'results' :
    actions.some(a => a.op === 'search') ? 'search' : 'page';
  const regions = [...new Set(actions.map(a => a.region))].sort();
  const structure = ats.has(family) ? [structural] :
    [structural, actions.some(a => a.op === 'search'), actions.some(a => a.pagination), nodes.some(n => n.tag === 'main' || n.attrs.role === 'main')];
  const kind = { family, path, structure, name: structural, id: hash([family, path, structure]) };
  const priceNodes = nodes.filter(n => n.attrs.itemprop === 'price' || /(?:^|[\s_-])(?:price|x-price-primary)(?:$|[\s_-])/.test(n.attrs.class ?? ''));
  const price = listingPage ? priceNodes.map(n => pricePattern.exec(visibleLabel(n))?.[0]).find(Boolean) ??
    nodes.filter(n => n.tag === 'span').map(n => pricePattern.exec(visibleLabel(n))?.[0]).find(Boolean) : undefined;
  const ranked = actions.filter(a => !grouped.has(a.id));
  const focus = ranked.filter(a => a.op !== 'link' || a.application || a.pagination ||
    term && a.label.toLowerCase().includes(term.toLowerCase()));
  const shortlist = new Set([...focus.slice(0, 32), ...ranked.slice(0, 26)]);
  const lines = ['# ' + (heads[0] ?? (title || path)), kind.family + ' ' + kind.name + ' ' + path];
  if (heads.length > 1 && !actions.some(action => action.posting || action.listing)) {
    lines.push(...heads.slice(1, 5).map(text => 'Heading ' + text));
  }
  if (price) lines.push('Price ' + price);
  if (hasApplication) lines.push('Application form · ' + fields.length + ' fields');
  if (blockedPagination.length) lines.push('Pagination · ' + [...new Set(blockedPagination)].join(', ') + ' [guarded]');
  const row = a => a.id + ' ' + (a.pagination ? 'pagination' : a.op) + ' ' + a.label + (a.price ? ' | ' + a.price : '');
  for (const region of regions) {
    const items = actions.filter(a => a.region === region && shortlist.has(a) && !grouped.has(a.id));
    if (items.length) lines.push('## ' + region + (items[0].regionName ? ' · ' + items[0].regionName : ''), ...items.map(row));
  }
  const listed = groupsShown.slice(0, 10);
  for (const { rows, shown } of listed) {
    lines.push('list ' + rows.length + ' × [title, ' + (rows.some(a => a.price) ? 'price, ' : '') + 'link]', ...shown.map(row));
  }
  return {
    actions, hasApplication, kind, headings: heads, nodes, templates: groups, editable: fields.length > 0,
    view: { url: url.href, kind, heading: heads[0] ?? title, title, price, regions,
      text: lines.join('\n'), items: [...shortlist].filter(a => !grouped.has(a.id)).map(compact),
      lists: listed.map(({ rows, shown }) => ({ count: rows.length, columns: rows.some(a => a.price) ?
        ['title', 'price', 'link'] : ['title', 'link'], rows: shown.map(compact) })),
      fieldCount: hasApplication ? fields.length : undefined,
      form: hasApplication ? infer(observed, new Map(), { focus: true })
        .filter(control => control.visible && control.kind !== 'link')
        .map(({ kind, label, group, commit }) => ({ kind, label, group, commit })) : undefined },
  };
}
