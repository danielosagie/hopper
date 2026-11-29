import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { robotsAdmission, robotsUserAgent } from '../../../src/robots.mjs';
import { swapReady } from '../../../src/timing.mjs';
import { manifest, replayUrl } from './data.mjs';

const [output, campaign] = process.argv.slice(2);
if (!output || !campaign) throw Error('Pass the output and campaign directories.');
const directory = resolve(output);
const robots = [];
const resources = {};
const status = {};
const chains = {};
const pending = new Map();
const hash = value => createHash('sha256').update(value).digest('hex');
const admit = robotsAdmission({
  record({ url, status, text, error }) {
    const delays = [...(text ?? '').matchAll(/^\s*crawl-delay\s*:\s*(\d+(?:\.\d+)?)\b/gim)];
    const intervalMs = Math.max(2000, ...delays.map(match => 1000 * Number(match[1])));
    pending.set(new URL(url).origin, { intervalMs, readyAt: performance.now() + intervalMs });
    robots.push({ url, status, intervalMs, policySha256: text === undefined ? undefined : hash(text), error });
  },
});
const html = 'text/html; charset=utf-8';
const mirrorFor = index => `http://127.0.0.${30 + index}:8765`;

async function save(url, mirror, original, body, source) {
  const key = mirror + url.pathname + url.search;
  const sha256 = hash(body);
  await writeFile(join(directory, sha256), body);
  resources[key] = { source, type: html, sha256, originalSha256: hash(original), bytes: Buffer.byteLength(body) };
  return key;
}

async function document(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid capture URL');
  await swapReady();
  await admit(url.href);
  const pace = pending.get(url.origin);
  await delay(Math.max(0, pace.readyAt - performance.now()));
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(18000),
      headers: { 'User-Agent': robotsUserAgent } });
    if (response.status >= 300 && response.status < 400) {
      const target = new URL(response.headers.get('location') ?? '', url);
      await response.body?.cancel();
      throw Error(`HTTP ${response.status} redirect to ${target.origin}${target.pathname}`);
    }
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
      await response.body?.cancel();
      throw Error(`Expected HTML at ${url.pathname}. Received HTTP ${response.status}.`);
    }
    const body = await response.text();
    if (Buffer.byteLength(body) > 5 * 1024 * 1024) throw Error('Document exceeded capture limit');
    return body;
  } finally { pace.readyAt = performance.now() + pace.intervalMs; }
}

function localHtml(body, { origin }, mirror) {
  return body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]+(?:stylesheet|prefetch|preload|preconnect)[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replaceAll(origin, mirror).replaceAll('//' + new URL(origin).host + '/', mirror + '/');
}

function hrefs(body) {
  return [...body.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)].map(match => match[1].replaceAll('&amp;', '&'));
}

async function capture(site, index) {
  const mirror = mirrorFor(index);
  const entry = new URL(site.url);
  status[site.id] = { entry: replayUrl(site, index) };
  const replayPath = new URL(status[site.id].entry);
  const result = status[site.id];
  const pages = new Map();
  async function get(raw) {
    const url = new URL(raw, entry);
    if (url.origin !== entry.origin) throw Error(`Cross-origin capture hand-off to ${url.origin}${url.pathname}`);
    if (pages.has(url.href)) return pages.get(url.href);
    const original = await document(url);
    const replay = await save(url.href === entry.href ? replayPath : url, mirror, original, localHtml(original, url, mirror), url.href);
    const page = { url, replay, original };
    pages.set(url.href, page);
    return page;
  }
  if (site.capture) {
    const bundle = resolve(campaign, site.capture);
    const rendered = resolve(bundle, '..', '..', 'pipeline', 'replay.html');
    const [capture, body] = await Promise.all([readFile(bundle), readFile(rendered, 'utf8')]);
    await save(replayPath, mirror, body, body, 'C8 capture-rendered Chromium fixture');
    Object.assign(result, { status: 'prior-capture', captureSha256: hash(capture), live: 'Facebook listing access requires sign-in and robots.txt disallows the path.' });
    return;
  }
  const start = await get(entry);
  if (site.id === 'hockey') {
    chains[site.id] = {};
    for (const query of site.queries) {
      const search = await get(entry.pathname + '?' + new URLSearchParams({ q: query }));
      // The pagination indexes its first page at zero.
      const next = hrefs(search.original).find(link => new URL(link, entry).searchParams.get('page_num') === '1');
      if (!next) throw Error('Filtered page has no second page for ' + query);
      const page = await get(next);
      chains[site.id][query] = [search.replay, page.replay];
    }
  }
  if (site.id === 'tables') {
    chains[site.id] = {};
    const computers = hrefs(start.original).find(link => /\/computers\/?$/.test(link));
    if (!computers) throw Error('No Computers link in the capture');
    const section = await get(computers);
    for (const query of site.queries) {
      const category = hrefs(section.original).find(link => new URL(link, entry).pathname.endsWith('/computers/' + query.toLowerCase()));
      if (!category) throw Error(`No ${query} link in the capture`);
      const page = await get(category);
      const product = hrefs(page.original).find(link => /\/product\/\d+/.test(link));
      if (!product) throw Error(`No ${query} product link in the capture`);
      const final = await get(product);
      chains[site.id][query] = [section.replay, page.replay, final.replay];
    }
  }
  if (site.id === 'craigslist') {
    const post = hrefs(start.original).find(link => link.includes('/c/nyc') || link.includes('post.craigslist.org'));
    if (!post) throw Error('No posting entry in the capture');
    await get(post);
    throw Error('Listing wizard requires a server-side step before item entry');
  }
  if (site.id === 'smartrecruiters') {
    const apply = hrefs(start.original).find(link => link.includes('smartrecruiters.com') && link.includes('/oneclick-ui/'));
    if (!apply) throw Error('No application link in the captured HTML');
    await get(apply);
  }
  if (site.category === 'application' && !/<(?:input|textarea)\b[^>]*(?:first.name|full.name|autocomplete=["'](?:name|given-name))/i.test(start.original)) {
    throw Error('The captured document does not contain an applicant form.');
  }
  if (site.id === 'gutenberg') throw Error('Advanced search requires a captured result route.');
  result.status = 'captured';
}

await mkdir(directory, { recursive: true });
await Promise.allSettled(manifest.sites.map(async (site, index) => {
  try { await capture(site, index); }
  catch (error) { Object.assign(status[site.id], { status: 'blocked', reason: error.message, network: error.cause?.code }); }
  console.log(site.id, status[site.id].status, status[site.id].reason ?? '');
}));
await writeFile(join(directory, 'manifest.json'), JSON.stringify({ capturedAt: new Date().toISOString(), robots, status, chains, resources }, null, 2) + '\n');
