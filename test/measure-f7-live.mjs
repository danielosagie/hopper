import { appendFile, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';

const evidence = 'research/evidence/f7';
const modelUrl = process.argv[2];
const directory = await mkdtemp(join(tmpdir(), 'fc-f7-live-'));
await mkdir(evidence, { recursive: true });
const append = (file, row) => appendFile(join(evidence, file + '.jsonl'), JSON.stringify(row) + '\n');
const lines = async path => (await readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
})).split('\n').filter(Boolean).map(JSON.parse);
const postingId = url => new URL(url).searchParams.get('token') ??
  url.match(/(?:\d{5,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=\/|$)/i)?.[0]?.toLowerCase();
const historical = await Promise.all(['research/evidence/load-budget.jsonl', 'research/evidence/f2/load-budget.jsonl',
  'research/evidence/f4/load-budget.jsonl', 'research/evidence/f5/load-budget.jsonl', 'research/evidence/f7/load-budget.jsonl'].map(lines));
const oldForms = await Promise.all(['fixtures/corpus.json', 'fixtures/corpus-f2.json', 'fixtures/corpus-f4.json',
  'research/evidence/f6/discovery.json'].map(path => readFile(path, 'utf8')));
const oldIds = new Set(oldForms.flatMap(raw => raw.match(/(?:\b\d{6,10}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b)/gi) ?? []));
for (const row of historical.flat()) {
  const id = postingId(row.url);
  if (id) oldIds.add(id);
}

const priorGoals = historical[3].concat(historical[4]);
const counts = new Map(priorGoals.map(row => [row.url, row.load]));
const policies = new Map();
const originTimes = new Map();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
let app;
let visit;

function parseRobots(text) {
  const groups = [];
  let group;
  for (const line of text.split(/\r?\n/)) {
    const [, key, value] = line.replace(/#.*/, '').trim().match(/^([\w-]+):\s*(.+)$/) ?? [];
    if (!key) continue;
    if (key.toLowerCase() === 'user-agent') {
      if (!group || group.paths.length) groups.push(group = { agents: [], paths: [] });
      group.agents.push(value.toLowerCase());
    } else if (group && /^(allow|disallow)$/i.test(key)) {
      const anchored = value.endsWith('$');
      const path = anchored ? value.slice(0, -1) : value;
      const pattern = path.split('*').map(item => item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      group.paths.push({ pattern: new RegExp('^' + pattern + (anchored ? '$' : '')), length: path.replaceAll('*', '').length,
        allow: key.toLowerCase() === 'allow' });
    }
  }
  return groups.filter(group => group.agents.includes('*')).flatMap(group => group.paths)
    .sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
}

async function robots(origin) {
  const url = origin + '/robots.txt';
  let response;
  const row = { url };
  const elapsed = clock();
  try {
    response = await context.request.get(url, { maxRedirects: 0, timeout: 9000 });
    row.status = response.status();
    if (response.ok()) row.body = await response.text();
  } catch (error) {
    row.error = String(error).split('\n')[0];
  } finally {
    await response?.dispose();
  }
  row.timing = elapsed();
  await append('robots', row);
  return { status: row.status, rules: parseRobots(row.body ?? ''),
    denied: /the use of robots or other automated means.*(?:prohibited|permission)/is.test(row.body ?? '') ||
      row.body === undefined && ![404, 410].includes(row.status) };
}

async function admit(url, resource = false) {
  const { origin, pathname, search, hostname } = new URL(url);
  if (!policies.has(origin)) policies.set(origin, robots(origin));
  const policy = await policies.get(origin);
  const staticManifest = resource && hostname === 'cdn.ashbyprd.com' && pathname.endsWith('/.vite/manifest.json') && policy.status === 403;
  let reason;
  if (!staticManifest && policy.denied || policy.rules.find(rule => rule.pattern.test(pathname + search))?.allow === false) {
    reason = 'robots.txt policy';
  } else if (!resource && (counts.get(url) ?? 0) >= 3) {
    reason = 'three-load limit';
  } else if (!resource && visit?.kind === 'fill' && visit.documents) {
    reason = 'one document load per fill';
  }
  if (reason) {
    await append('denials', { ...visit, url: origin + pathname, reason, resource });
    throw Error(reason + ' at ' + origin + pathname);
  }
  if (resource) return;
  const wait = Math.max(0, 1000 - (Date.now() - (originTimes.get(origin) ?? 0)));
  if (wait) await pause(wait);
  originTimes.set(origin, Date.now());
  const load = (counts.get(url) ?? 0) + 1;
  counts.set(url, load);
  visit.documents = (visit.documents ?? 0) + 1;
  await append('load-budget', { ...visit, url, load, at: new Date().toISOString() });
  return { load };
}

const configs = {
  ashby: { companies: ['hex', 'workos', 'perplexity', 'mercury', 'clickhouse', 'deel', 'webflow', 'linear'],
    feed: company => 'https://api.ashbyhq.com/posting-api/job-board/' + company,
    form: (job) => job.applyUrl, target: 4 },
  greenhouse: { companies: ['figma', 'reddit', 'stripe', 'datadog', 'airbnb', 'cloudflare', 'vercel', 'anthropic'],
    feed: company => 'https://boards-api.greenhouse.io/v1/boards/' + company + '/jobs',
    form: (job, company) => 'https://job-boards.greenhouse.io/embed/job_app?for=' + company + '&token=' + job.id, target: 3 },
  lever: { companies: ['wealthfront', 'palantir', 'zoox', 'sep', 'cmgx', 'ro', 'appian', 'khanacademy'],
    feed: company => 'https://api.lever.co/v0/postings/' + company + '?mode=json&limit=20',
    form: job => job.applyUrl ?? job.hostedUrl + '/apply', target: 3 },
};

async function discover() {
  const entries = [];
  for (const [family, config] of Object.entries(configs)) {
    let found = 0;
    for (const company of config.companies) {
      const url = config.feed(company);
      const elapsed = clock();
      const row = { family, company, url };
      let response;
      try {
        await swapReady();
        await admit(url, true);
        response = await context.request.get(url, { timeout: 10000, maxRedirects: 0 });
        row.status = response.status();
        if (!response.ok()) continue;
        const payload = await response.json();
        const jobs = Array.isArray(payload) ? payload : payload.jobs;
        const choice = jobs?.find(job => {
          const page = config.form(job, company);
          const id = page && postingId(page);
          return id && !oldIds.has(id) && /engineer|designer|analyst|manager/i.test(job.title ?? job.text);
        });
        if (!choice) continue;
        const form = config.form(choice, company);
        await admit(form, true);
        oldIds.add(postingId(form));
        row.entry = { url: form, title: choice.title ?? choice.text, family, company };
        entries.push(row.entry);
        if (++found === config.target) break;
      } catch (error) {
        row.error = String(error).split('\n')[0];
      } finally {
        await response?.dispose();
        await append('discovery', { ...row, timing: elapsed() });
      }
    }
  }
  return entries;
}

try {
  const data = JSON.parse(await readFile('fixtures/profile.json', 'utf8'));
  const existing = await readFile(join(evidence, 'live-entries.json'), 'utf8').catch(() => '');
  const entries = existing ? JSON.parse(existing) : await discover();
  if (!existing) await writeFile(join(evidence, 'live-entries.json'), JSON.stringify(entries, null, 2) + '\n');
  if (process.argv.includes('--discover')) process.exitCode = entries.length >= 10 ? 0 : 1;
  else {
    app = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, modelUrl,
      resolveEntry: () => ({ admitDocument: url => admit(url), admitRead: url => admit(url, true) }),
      admitNavigation: admit, navigationDiagnostics: false, navigationReplay: () => true });
    const client = createClient({ baseUrl: app.url, token: (await readFile(app.tokenPath, 'utf8')).trim() });
    const completed = await lines(join(evidence, 'live.jsonl'));
    for (const phase of ['cold', 'replay']) {
      for (const entry of entries) {
        if (completed.some(row => row.url === entry.url && row.phase === phase)) continue;
        await swapReady();
        visit = { kind: 'fill', id: entry.family + '/' + entry.company, phase };
        const elapsed = clock();
        let receipt;
        try {
          const { runId } = await client.fill(entry.url, data);
          receipt = await client.runs.get(runId);
        } catch (error) {
          receipt = { error: String(error), status: 'error' };
        }
        const { steps, ...run } = receipt;
        const row = { ...entry, phase, load: counts.get(entry.url), wall: elapsed(), ...run };
        await append('live', row);
        console.log('fill', visit.id, phase, run.status, (run.proof ?? []).filter(field => field.match).length, run.gate ?? run.error ?? '');
      }
      await app.service.waitForVerification();
    }
    const goal = 'Open the application for the first job whose title contains "Engineer".';
    const ashbyRows = await lines('research/evidence/f5/goals.jsonl');
    const candidates = [...new Map(ashbyRows.filter(row => row.family === 'ashby').map(row => [row.url, row])).values()];
    const goals = await lines(join(evidence, 'ashby-goals.jsonl'));
    for (const { url, id } of candidates) {
      if (goals.some(row => row.url === url)) continue;
      await swapReady();
      visit = { kind: 'navigate', id, phase: 'f7' };
      const elapsed = clock();
      let receipt;
      try { receipt = await client.navigate(url, goal); }
      catch (error) { receipt = { error: String(error), status: 'error' }; }
      const { pages, view, ...run } = receipt;
      const row = { id, url, ...run, elapsed: elapsed(), fieldCount: view?.fieldCount, destination: view?.url,
        pages: pages?.map(({ view: page, ...rest }) => ({ ...rest, fieldCount: page?.fieldCount })) };
      await append('ashby-goals', row);
      console.log('navigate', id, run.status, row.fieldCount ?? 0, run.error ?? run.gate ?? '');
    }
  }
} finally {
  await app?.close();
  await browser.close();
  await rm(directory, { recursive: true, force: true });
}
