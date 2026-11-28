import { hopperEnv } from '../src/env.mjs';
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../src/browser.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';

const evidence = process.argv[2] ?? 'research/evidence/f5';
const work = process.argv[3] ?? await mkdtemp(join(tmpdir(), 'form-compiler-f5-'));
await mkdir(evidence, { recursive: true });
console.log('State directory', work);

const jobGoal = 'Open the application for the first job whose title contains "Engineer".';
const jobs = (family, origin, companies) => companies.map(company => ({
  id: family + '/' + company, family, url: origin + '/' + company, goal: jobGoal,
}));
const matrix = [
  ...jobs('greenhouse', 'https://job-boards.greenhouse.io', ['reddit', 'scaleai', 'anthropic', 'databricks', 'duolingo', 'mongodb', 'stripe', 'robinhood']),
  ...jobs('greenhouse', 'https://job-boards.greenhouse.io', ['vercel', 'togetherai', 'BitGo', 'checkr', 'webflow', 'boxinc'])
    .map((entry, index) => ({ ...entry, firstPhase: index < 2 ? 'cold' : 'cross-company' })),
  ...jobs('lever', 'https://jobs.lever.co', ['wealthfront', 'palantir', 'zoox', 'cmgx']),
  ...jobs('lever', 'https://jobs.lever.co', ['sep']).map(entry => ({ ...entry, firstPhase: 'cross-company' })),
  ...jobs('ashby', 'https://jobs.ashbyhq.com', ['notion', 'openai', 'ramp', 'linear']),
  ...jobs('ashby', 'https://jobs.ashbyhq.com', ['modal', 'cohere', 'ElevenLabs', 'zapier', 'hex', 'Perplexity', 'workos', 'retool', 'claylabs']),
  ...['linen shirt', 'chelsea boots'].map(query => ({ id: 'ebay/' + query, family: 'ebay',
    url: 'https://www.ebay.com/', goal: 'Search for "' + query + '", open the first result and read its price.' })),
  { id: 'craigslist/bike', family: 'craigslist', url: 'https://newyork.craigslist.org/',
    goal: 'Open the for-sale section, search for "bike" and open the first listing.' },
  { id: 'pinkbike/bike', family: 'pinkbike', url: 'https://www.pinkbike.com/buysell/',
    goal: 'Search for "bike" and open the first listing.' },
  { id: 'mercari/bike', family: 'mercari', url: 'https://www.mercari.com/',
    goal: 'Search for "bike" and open the first listing.' },
  { id: 'ecrater/bike', family: 'ecrater', url: 'https://www.ecrater.com/',
    goal: 'Search for "bike" and open the first listing.' },
  { id: 'bonanza/bike', family: 'bonanza', url: 'https://www.bonanza.com/',
    goal: 'Search for "bike" and open the first listing.' },
  { id: 'bikezap/bike', family: 'bikezap', url: 'https://bikezap.in/',
    goal: 'Search for "bike" and open the first listing.' },
  { id: 'mdn/fetch', family: 'mdn', url: 'https://developer.mozilla.org/en-US/',
    goal: 'Reach the Fetch API documentation page.', data: { title: 'Fetch API' } },
];
const selected = process.argv.slice(4);
const entries = selected.length ? matrix.filter(entry => selected.some(prefix => entry.id.startsWith(prefix))) : matrix;
const ledger = join(evidence, 'load-budget.jsonl');
const rows = join(evidence, 'goals.jsonl');
const readLines = async path => (await readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
})).split('\n').filter(Boolean).map(JSON.parse);
const priorLoads = await readLines(ledger);
const results = await readLines(rows);
const counts = new Map();
const policy = new Map();
const pendingPolicy = new Map();
const recent = new Map();
for (const row of priorLoads) counts.set(row.url, row.load);

function rules(text) {
  const groups = [];
  let group;
  for (const raw of text.split(/\r?\n/)) {
    const [key, value] = raw.replace(/#.*/, '').trim().split(/:\s*(.*)/s);
    if (!value || !key) continue;
    if (key.toLowerCase() === 'user-agent') {
      if (!group || group.rules.length) groups.push(group = { agents: [], rules: [] });
      group.agents.push(value.toLowerCase());
    } else if (group && /^(allow|disallow)$/i.test(key)) {
      const end = value.endsWith('$');
      const path = end ? value.slice(0, -1) : value;
      const pattern = path.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      group.rules.push({ test: new RegExp('^' + pattern + (end ? '$' : '')), size: path.replaceAll('*', '').length,
        allow: /^allow$/i.test(key) });
    }
  }
  return groups.filter(group => group.agents.includes('*')).flatMap(group => group.rules)
    .sort((a, b) => b.size - a.size || Number(b.allow) - Number(a.allow));
}

const browser = await launch();
const robotContext = await browser.newContext();
let app;
let receipt;
let stopping = false;
const requestStop = () => { stopping = true; };
process.once('SIGTERM', requestStop);
process.once('SIGINT', requestStop);

async function readRobots(origin) {
  const url = origin + '/robots.txt';
  const observation = { url };
  const started = clock();
  let response;
  try {
    response = await robotContext.request.get(url, { maxRedirects: 0, timeout: 9000 });
    observation.status = response.status();
    if (observation.status < 300 && observation.status >= 200) observation.text = await response.text();
  } catch (error) {
    observation.error = String(error).split('\n')[0];
  } finally {
    observation.timing = started();
    await response?.dispose();
  }
  await appendFile(join(evidence, 'robots.jsonl'), JSON.stringify(observation) + '\n');
  const restricted = /the use of robots or other automated means.*(?:prohibited|permission)/is.test(observation.text ?? '');
  const denied = restricted ? 'robots.txt states automated access requires permission' :
    observation.status === 404 || observation.status === 410 ? null :
    observation.text === undefined ? 'robots.txt unavailable (' + (observation.status ?? observation.error) + ')' : null;
  const decision = { denied, status: observation.status, rules: rules(observation.text ?? '') };
  return decision;
}

async function robots(origin) {
  if (policy.has(origin)) return policy.get(origin);
  if (!pendingPolicy.has(origin)) pendingPolicy.set(origin, readRobots(origin));
  const decision = await pendingPolicy.get(origin);
  policy.set(origin, decision);
  pendingPolicy.delete(origin);
  return decision;
}

async function admit(url, resource = false) {
  const address = new URL(url);
  const robotsPolicy = await robots(address.origin);
  // A referenced static asset can have an unavailable robots file, as defined by RFC 9309.
  const unavailableAssetPolicy = resource && address.hostname === 'cdn.ashbyprd.com' &&
    /\/\.vite\/manifest\.json$/.test(address.pathname) && robotsPolicy.status === 403;
  const rejected = (unavailableAssetPolicy ? null : robotsPolicy.denied) ?? (robotsPolicy.rules.find(rule => rule.test.test(address.pathname + address.search))?.allow === false ?
    'robots.txt disallows this path' : null);
  if (rejected) {
    if (!resource) await appendFile(join(evidence, 'denials.jsonl'), JSON.stringify({ ...receipt, url, reason: rejected }) + '\n');
    throw Error(rejected + ' at ' + address.origin + address.pathname);
  }
  if (resource) return;
  const load = (counts.get(url) ?? 0) + 1;
  if (load > 3) throw Error('Three-load limit for ' + url);
  const wait = Math.max(0, 900 - (Date.now() - (recent.get(address.origin) ?? 0)));
  if (wait) await pause(wait);
  recent.set(address.origin, Date.now());
  counts.set(url, load);
  const sample = { ...receipt, url, load, at: new Date().toISOString() };
  await appendFile(ledger, JSON.stringify(sample) + '\n');
  return { load };
}

async function pass(entry, phase) {
  if (stopping || results.some(row => row.id === entry.id && row.phase === phase)) return;
  await swapReady();
  receipt = { id: entry.id, phase };
  const total = clock();
  let trace;
  try {
    const response = await client.navigate(entry.url, entry.goal, entry.data);
    trace = { ...response, pages: response.pages.map(({ view, ...page }) => page),
      view: response.view && { url: response.view.url, heading: response.view.heading,
        price: response.view.price, fieldCount: response.view.fieldCount } };
  } catch (error) {
    trace = { error: String(error), status: 'error' };
  }
  const sample = { ...entry, phase, elapsed: total(), ...trace };
  await appendFile(rows, JSON.stringify(sample) + '\n');
  results.push(sample);
  console.log(entry.id, phase, sample.status, sample.view?.heading ?? '', sample.error ?? sample.gate ?? '',
    sample.modelCalls ?? '-', JSON.stringify(sample.map ?? {}), sample.timings?.processing.ms ?? '-');
}

let client;
try {
  app = await startServer({ directory: work, port: 0, maxSessions: 1, migrate: false,
    model: hopperEnv('HOPPER_NAV_NO_MODEL') !== '1', admitNavigation: admit, navigationDiagnostics: true,
    navigationReplay: () => receipt.phase !== 'cold' });
  const token = (await readFile(app.tokenPath, 'utf8')).trim();
  client = createClient({ baseUrl: app.url, token });
  if (hopperEnv('HOPPER_NAV_PHASE')) {
    for (const entry of entries) await pass(entry, hopperEnv('HOPPER_NAV_PHASE'));
  } else {
    for (const entry of entries) await pass(entry, entry.firstPhase ?? 'cold');
    for (const entry of entries) await pass(entry, 'map');
  }
  await writeFile(join(evidence, 'site-map.json'), JSON.stringify(await client.siteMap(), null, 2) + '\n');
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(app.url + '/#site-map');
  await page.getByLabel('Local bearer token').fill(token);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('heading', { name: 'Site map', exact: true }).waitFor({ timeout: 4000 });
  await page.screenshot({ path: join(evidence, 'site-map.png') });
} finally {
  await app?.close();
  await browser.close();
}
