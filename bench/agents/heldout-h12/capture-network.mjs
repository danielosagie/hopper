import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { robotsAdmission, robotsUserAgent } from '../../../src/robots.mjs';
import { swapReady } from '../../../src/timing.mjs';
import { readUrl } from '../../../src/navigation-guard.mjs';
import { manifest } from './data.mjs';
import { fulfill, readMethod, requestKey, responseHeaders, sha256 } from './network-replay.mjs';

const [output, executablePath, ...ids] = process.argv.slice(2);
if (!output || !executablePath || ids.some(id => !manifest.sites.some(site => site.id === id))) {
  throw Error('Pass the output directory, Chromium executable and optional frozen site IDs.');
}
const directory = resolve(output);
await mkdir(directory, { recursive: true });
const origins = new Map();
const robots = [];
const admit = robotsAdmission({ record({ url, status, text, error }) {
  const intervalMs = Math.max(2000, ...[...(text ?? '').matchAll(/^\s*crawl-delay\s*:\s*(\d+(?:\.\d+)?)/gim)]
    .map(match => Number(match[1]) * 1000));
  origins.set(new URL(url).origin, { intervalMs, next: Promise.resolve(), ready: performance.now() + intervalMs });
  robots.push({ url, time: new Date().toISOString(), status, error, intervalMs,
    policySha256: text === undefined ? undefined : sha256(text) });
} });
const byteLimit = 96 * 1024 * 1024;
let totalBytes = 0;
const seenBodies = new Set();
async function readBody(response, maxBytes) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw Error('Response exceeded the capture byte limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}
async function fetchPublic(url, method, headers, signal) {
  await admit(url.href);
  const pace = origins.get(url.origin);
  const next = pace.next.then(async () => {
    await delay(Math.max(0, pace.ready - performance.now()), undefined, { signal });
    signal.throwIfAborted();
    try {
      const response = await fetch(url, { method, headers, redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]) });
      return { status: response.status, headers: responseHeaders(response.headers),
        body: await readBody(response, 12 * 1024 * 1024) };
    } finally { pace.ready = performance.now() + pace.intervalMs; }
  });
  pace.next = next.catch(() => {});
  return next;
}

let browser;
const status = {};
const network = {};
async function saveManifest() {
  const pendingManifest = join(directory, 'manifest.pending.json');
  await writeFile(pendingManifest, JSON.stringify({ status, robots, network, resources: {} }, null, 2) + '\n');
  await rename(pendingManifest, join(directory, 'manifest.json'));
}
try {
  for (const site of manifest.sites.filter(site => !ids.length || ids.includes(site.id))) {
    if (site.capture) continue;
    await swapReady();
    const entry = new URL(site.url);
    const result = status[site.id] = { status: 'blocked', entry: entry.href, observations: [], denied: [] };
    const entries = network[site.id] = {};
    try {
      await admit(entry.href);
      result.robotsAllowed = true;
    } catch (error) {
      result.robotsAllowed = false;
      result.reason = error.message;
      await saveManifest();
      console.log(site.id, result.status, result.reason);
      continue;
    }
    await saveManifest();
    browser ??= await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-background-networking',
      '--disable-quic', '--disable-sync'] });
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block', userAgent: robotsUserAgent });
    const signal = AbortSignal.timeout(330000);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const send = (method, params) => cdp.send(method, params);
    const pending = new Set();
    context.on('page', other => { if (other !== page) void other.close().catch(() => {}); });
    await context.routeWebSocket('**/*', socket => {
      result.denied.push({ method: 'WEBSOCKET', url: socket.url(), reason: 'Non-HTTP connection' });
      socket.close();
    });
    cdp.on('Fetch.requestPaused', ({ requestId, request, resourceType }) => {
      const { url: raw, method } = request;
      const operation = (async () => {
        let response;
        try {
          const url = new URL(raw);
          if (!readMethod(method) || request.hasPostData || request.postData) throw Error('Request is not read-only');
          if (url.protocol !== 'https:' || url.port || url.username || url.password ||
            !url.hostname.includes('.') || /^(?:\d+\.|\[)/.test(url.hostname) ||
            /\.(?:localhost|local|internal|test)$/.test(url.hostname)) throw Error('Only public HTTPS requests are captured');
          if (/recaptcha|hcaptcha|captcha-delivery|\/cdn-cgi\/challenge-platform\//i.test(url.origin + url.pathname)) {
            throw Error('Verification requests are outside the capture');
          }
          if (!readUrl(url.href)) throw Error('Protected capture destination');
          if (resourceType === 'Document' && (url.origin !== entry.origin ||
            /\b(?:login|log-?in|sign-?in|sign-?up|create-?account|captcha|checkout|submit)\b/i.test(url.pathname))) {
            throw Error('Outside the public capture path');
          }
          const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) =>
            /^(?:accept(?:-language)?|origin|referer|sec-fetch-(?:dest|mode|site|user))$/i.test(name)));
          headers['User-Agent'] = robotsUserAgent;
          response = await fetchPublic(url, method, headers, signal);
          const digest = sha256(response.body);
          if (!seenBodies.has(digest)) {
            if (totalBytes + response.body.length > byteLimit) throw Error('Capture exceeded the archive byte limit');
            totalBytes += response.body.length;
            await writeFile(join(directory, digest), response.body);
            seenBodies.add(digest);
          }
          const key = requestKey(method, raw);
          const value = { status: response.status, sha256: digest, bytes: response.body.length, headers: response.headers, resourceType };
          const previous = entries[key];
          if (!previous) entries[key] = value;
          else if (previous.status !== value.status || previous.sha256 !== digest ||
            ['location', 'vary', 'content-type', 'content-security-policy', 'access-control-allow-origin']
              .some(name => previous.headers[name] !== value.headers[name])) previous.ambiguous = true;
        } catch (error) {
          response = undefined;
          result.denied.push({ method, url: raw, resourceType, reason: error.message });
        }
        await fulfill(send, requestId, response).catch(error => {
          result.denied.push({ method, url: raw, resourceType, reason: error.message });
        });
      })();
      pending.add(operation);
      void operation.finally(() => pending.delete(operation));
    });
    try {
      await send('Network.enable');
      await send('Network.setCacheDisabled', { cacheDisabled: true });
      await send('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
      const response = await page.goto(entry.href, { waitUntil: 'domcontentloaded', timeout: 95000 });
      if (response && !response.ok()) throw Error(`Public entry returned HTTP ${response.status()}`);
      await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
      await explore(page, site, result);
    } catch (error) {
      result.reason = result.denied.find(row => row.url === entry.href)?.reason ?? error.message.split('\n')[0];
    } finally {
      await context.close();
      await Promise.allSettled(pending);
    }
    console.log(site.id, result.status, result.reason ?? '', Object.keys(entries).length, 'responses', result.denied.length, 'denied');
    await saveManifest();
  }
} finally { await browser?.close(); }

async function observe(page, result) {
  result.observations.push(await page.evaluate(() => ({
    url: location.href, title: document.title,
    body: document.body?.innerText.trim().slice(0, 1200),
    controls: [...document.querySelectorAll('input,select,textarea,button,[role=combobox],a[href]')]
      .filter(node => node.getClientRects().length).slice(0, 120)
      .map(node => ({ tag: node.localName, type: node.type || undefined, id: node.id || undefined,
        name: node.name || undefined, label: node.getAttribute('aria-label') ||
          node.labels?.[0]?.innerText.trim() || node.innerText.trim().slice(0, 120) || undefined })),
  })));
  const { title, body } = result.observations.at(-1);
  if (/^(?:just a moment|verify (?:you are|that you are) human|checking your browser|access denied)/i.test(title) ||
      /^(?:verify (?:that )?you are human|complete the security check|checking your browser)/i.test(body ?? '')) {
    throw Error('Verification screen or access denial');
  }
}

async function explore(page, site, result) {
  await observe(page, result);
  if (site.id === 'hockey') {
    const query = page.locator('input[name=q]');
    if (await query.evaluate(input => input.form?.method) !== 'get') throw Error('Hockey search is not a GET form');
    await query.fill(site.queries[0]);
    await query.press('Enter');
    await page.waitForURL(url => url.searchParams.get('q') === site.queries[0]);
    const filtered = page.url();
    const next = page.getByRole('link', { name: '2', exact: true });
    const href = await next.getAttribute('href', { timeout: 6000 });
    if (!href) throw Error('Filtered hockey results have no page-two link');
    const pageTwo = new URL(href, filtered);
    if (pageTwo.searchParams.get('q') !== site.queries[0]) throw Error('Page two loses the requested filter');
    await next.click();
    await page.waitForURL(pageTwo.href);
    const row = page.locator('tr.team').first();
    const [team, year, wins] = await Promise.all(['name', 'year', 'wins']
      .map(name => row.locator('.' + name).innerText({ timeout: 6000 })));
    result.search = { visits: [site.url, filtered, pageTwo.href],
      expected: { team: team.trim(), year: year.trim(), wins: wins.trim() } };
    await observe(page, result);
    result.status = 'captured';
    return;
  }
  if (site.id === 'gutenberg') {
    const link = page.getByRole('link', { name: /advanced search/i }).first();
    const href = await link.getAttribute('href', { timeout: 10000 });
    if (!href) throw Error('No public Advanced Search link');
    const advanced = new URL(href, page.url()).href;
    await link.click();
    await page.waitForURL(advanced);
    result.searches = [];
    for (const [author, title] of site.queries) {
      if (result.searches.length) await page.goto(advanced, { waitUntil: 'domcontentloaded' });
      await observe(page, result);
      const authorInput = page.locator('input[name=author]');
      const form = page.locator('form').filter({ has: authorInput });
      if (await form.evaluate(node => node.method) !== 'get') throw Error('Advanced Search is not a GET form');
      await authorInput.fill(author);
      await form.locator('input[name=title]').fill(title);
      const languageSelect = form.locator('select[name=lang], select[name=language]');
      if (await languageSelect.count()) await languageSelect.selectOption({ label: 'English' });
      else await form.locator('input[name=lang], input[name=language]').fill('English');
      await form.getByRole('button', { name: /search/i }).click();
      await page.waitForURL(url => url.searchParams.get('author') === author && url.searchParams.get('title') === title);
      await observe(page, result);
      const match = page.locator('.booklink').filter({ has: page.locator('.title').filter({ hasText: title }) }).first();
      const [matchedTitle, matchedAuthor] = await Promise.all(['title', 'subtitle']
        .map(name => match.locator('.' + name).innerText({ timeout: 10000 })));
      result.searches.push({ visits: [site.url, advanced, page.url()],
        expected: { title: matchedTitle.trim(), author: matchedAuthor.trim() } });
    }
    result.status = 'captured';
    return;
  }
  if (site.id === 'workday' || site.id === 'smartrecruiters') {
    const name = site.id === 'workday' ? /^apply$/i : /^i.m interested$/i;
    const apply = page.getByRole('button', { name }).or(page.getByRole('link', { name })).first();
    if (site.id === 'workday') await apply.waitFor({ timeout: 120000 });
    await apply.click({ timeout: 6000 });
    if (site.id === 'workday') {
      await observe(page, result);
      await page.getByText(/^apply manually$/i).click({ timeout: 30000 });
    }
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
    await observe(page, result);
    if (site.id === 'workday' && await page.getByRole('heading', { name: /^(?:sign in|create account)$/i }).count()) {
      result.reason = 'Manual application requires signing in or creating an account';
      return;
    }
  }
  if (site.category === 'application') {
    const applicant = page.locator('input[autocomplete="given-name"],input[autocomplete="name"],input[name="name"],input[name="firstName"],input[name="first_name"],input#first_name');
    await applicant.first().waitFor({ state: 'visible', timeout: 10000 });
    if (site.id === 'lever') {
      const location = page.locator('#location-input');
      await location.scrollIntoViewIfNeeded({ timeout: 25000 });
      await location.pressSequentially('New York', { timeout: 25000 });
      await page.locator('.dropdown-location').first().waitFor({ timeout: 15000 }).catch(() => {});
      result.locationChoices = await page.locator('.dropdown-location').allTextContents();
    }
    if (site.id === 'greenhouse') {
      const country = page.locator('#country');
      if (await country.count()) {
        await country.press('ArrowDown', { timeout: 4000 });
        result.countryChoices = await page.getByRole('option').allTextContents();
        await page.keyboard.press('Escape');
      }
      const city = page.locator('#candidate-location');
      if (await city.count()) {
        await city.fill('New York', { timeout: 4000 });
        await page.getByRole('option').first().waitFor({ timeout: 15000 }).catch(() => {});
        result.locationChoices = await page.getByRole('option').allTextContents();
      }
    }
    await observe(page, result);
    result.status = 'captured';
  } else {
    result.reason = 'The starting page was recorded. The complete frozen task path still needs proof.';
  }
}
