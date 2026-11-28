import { compilePage } from '../src/page-view.mjs';
import { clean, parents, textOf } from '../src/observe.mjs';
import { applicationLink, readUrl } from '../src/navigation-guard.mjs';
import { navigationGate, navigate } from './navigation.mjs';

const jobId = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const greenhouse = /^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/;
const lever = /^jobs(?:\.eu)?\.lever\.co$/;
const collapse = /^(?:show|view|see|expand|load)\s+(?:(?:all|open|more|\d+)\s+)*(?:roles|jobs|positions|openings|more)\b/i;
const locationClass = /(?:^|[-_\s])(?:location|locations)(?:[-_\s]|$)/i;

export function documentKey(raw) {
  const url = new URL(raw);
  url.hash = '';
  url.searchParams.sort();
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|gh_src|lever-source|source|ref)$/i.test(key)) url.searchParams.delete(key);
  }
  if (greenhouse.test(url.hostname)) {
    url.hostname = url.hostname.replace(/^(?:job-)?boards\./, 'job-boards.');
    const id = /^\/[^/]+\/jobs\/(\d+)\/?$/.exec(url.pathname)?.[1];
    if (id && url.searchParams.get('gh_jid') === id) url.searchParams.delete('gh_jid');
  }
  url.pathname = url.pathname.replace(/\/$/, '') || '/';
  return url.href;
}

function posting(action, origin) {
  const url = new URL(action.href);
  const { hostname, pathname } = url;
  if (greenhouse.test(hostname) && /^\/[^/]+\/jobs\/\d+\/?$/.test(pathname)) {
    const canonical = new URL(documentKey(url.href));
    url.hostname = canonical.hostname;
    url.search = canonical.search;
    url.hash = '#app';
  }
  else if (lever.test(hostname) && new RegExp('^/[^/]+/' + jobId + '/?$', 'i').test(pathname)) url.pathname = pathname.replace(/\/$/, '') + '/apply';
  else if (/\.jobs\.personio\.(?:de|com)$/.test(hostname) && /^\/job\/\d+\/?$/.test(pathname)) url.pathname = pathname.replace(/\/$/, '') + '/apply';
  else if ((hostname.endsWith('.recruitee.com') || url.origin === origin) && /^\/o\/[\w-]+\/?$/.test(pathname)) url.pathname = pathname.replace(/\/$/, '') + '/c/new';
  else if (hostname.endsWith('.pinpointhq.com') && /^\/(?:[a-z]{2}\/)?postings\/[a-f0-9-]+\/?$/i.test(pathname)) url.pathname = pathname.replace(/\/$/, '') + '/applications/new';
  else if (hostname === 'ats.rippling.com' && new RegExp('^/[^/]+/jobs/' + jobId + '/?$', 'i').test(pathname)) url.pathname = pathname.replace(/\/$/, '') + '/apply';
  else if (!action.posting && !applicationLink(url) && !(url.origin === origin && /^\/jobs\/[\w-]+\/?$/.test(pathname))) return;
  if (!readUrl(url.href)) return;
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|gh_src|lever-source|source|ref)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

function roleLocation(node, depth) {
  if (locationClass.test(node.attrs.class ?? '') || node.attrs.itemprop === 'jobLocation') return clean(textOf(node, 4));
  if (depth === 0 || node.tag === 'a') return '';
  for (const child of node.children) {
    const text = roleLocation(child, depth - 1);
    if (text) return text;
  }
  return '';
}

function locationOf(node) {
  for (const row of [...parents(node)].slice(0, 4)) {
    if (row.children.filter(child => child.tag === 'a' || child.tag === 'tr').length > 1) break;
    for (const child of row.children) {
      const text = roleLocation(child, 2);
      if (text) return text.slice(0, 160);
    }
  }
  return '';
}

export function extractRoles(compiled, source) {
  const board = new URL(source);
  const slug = board.pathname.split('/').filter(Boolean)[0] ?? board.hostname.split('.')[0];
  const company = compiled.view.title.match(/^(?:Jobs|Careers)(?: at| —| \|)\s+(.+?)(?:\s*[|].*)?$/i)?.[1] ?? slug;
  const roles = [];
  for (const action of compiled.actions) {
    if (action.op !== 'link' || /^(?:apply(?: now| for this .*)?|learn more|view (?:job|role|details)|details|read more)$/i.test(action.label)) continue;
    const url = posting(action, board.origin);
    if (!url) continue;
    roles.push({ id: documentKey(url), url, title: action.label, company, location: locationOf(action.node),
      source, evidence: { url: compiled.view.url, link: action.href, text: action.label } });
  }
  return roles;
}

export async function discoverBoard({ target, url, store, signal }) {
  const goal = 'Read open roles on the job board';
  const nav = await navigate({ target, url, goal, plan: { key: 'task board' }, replay: false, store,
    destination: () => true, signal });
  if (!nav.reached) throw Object.assign(Error(nav.gate ?? nav.error), { code: nav.errorCode });
  let pageUrl = nav.view.url;
  const byRole = new Map();
  const seen = new Set();
  const failures = [];
  const origin = new URL(pageUrl).origin;
  let folds = 0;
  let pages = 1;
  let scanned = 0;
  while (true) {
    signal.throwIfAborted();
    const compiled = compilePage(await target.snapshot(false), pageUrl);
    for (const role of extractRoles(compiled, url)) byRole.set(role.id, role);
    scanned++;
    const action = compiled.actions.find(action => {
      if (action.op !== 'menu' || action.expanded || seen.has(pageUrl + ':' + action.node.backend)) return false;
      return collapse.test(action.label) || action.node.tag === 'summary' &&
        [...parents(action.node.parent)].some(node => node.tag === 'main' || node.attrs.role === 'main');
    }) ?? compiled.actions.find(action => action.op === 'link' && action.pagination &&
      /^(?:next(?: page)?|more|\d+)$/i.test(action.label) && new URL(action.href).origin === origin &&
      new URL(action.href).pathname === new URL(pageUrl).pathname &&
      !seen.has(documentKey(action.href)) && documentKey(action.href) !== documentKey(pageUrl));
    if (!action) break;
    if (scanned >= 80 || pages >= 12 && action.op === 'link') throw Error('board_scan_limit');
    seen.add(pageUrl + ':' + action.node.backend);
    if (action.href) seen.add(documentKey(pageUrl)).add(documentKey(action.href));
    try {
      const next = await target.followNavigation(action);
      const gate = navigationGate(await target.inspectGate(), next.status, '');
      if (gate) throw Error(gate);
      pageUrl = next.url;
      if (action.op === 'menu') folds++;
      else pages++;
    } catch (error) { failures.push({ label: action.label, error: error.message }); }
  }
  return { roles: [...byRole.values()], pages, folds, failures };
}
