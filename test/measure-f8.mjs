import { hopperEnv } from '../src/env.mjs';
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { pause, swapReady } from '../src/timing.mjs';
import * as fixtures from './support/f8.mjs';

const out = process.argv[2] ?? 'research/evidence/f8';
const captured = hopperEnv('HOPPER_F8_CAPTURED_DIR');
const state = await mkdtemp(join(tmpdir(), 'form-compiler-f8-'));
await mkdir(out, { recursive: true });
console.log('State directory', state);
const lines = async path => (await readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
})).split('\n').filter(Boolean).map(JSON.parse);
const put = (name, row) => appendFile(join(out, name + '.jsonl'), JSON.stringify(row) + '\n');
const prior = await lines(join(out, 'load-budget.jsonl'));
const counts = new Map();
for (const rows of await Promise.all(['research/evidence/f5/load-budget.jsonl', 'research/evidence/f7/load-budget.jsonl'].map(lines))) {
  for (const { url, load } of rows) counts.set(url, Math.max(load, counts.get(url) ?? 0));
}
for (const { url, load } of prior) counts.set(url, Math.max(load, counts.get(url) ?? 0));
const robot = robotsAdmission({ record: row => put('robots', row) });
const last = new Map();
let name;
async function admit(url, resource) {
  try { await robot(url); }
  catch (error) {
    await put('denials', { name, url, resource: Boolean(resource), reason: error.message });
    throw error;
  }
  if (resource) return;
  const origin = new URL(url).origin;
  const load = (counts.get(url) ?? 0) + 1;
  if (load > 3) throw Error('Three-load limit for ' + url);
  await pause(Math.max(0, 900 - (Date.now() - (last.get(origin) ?? 0))));
  last.set(origin, Date.now());
  counts.set(url, load);
  await put('load-budget', { name, url, load });
  return { load };
}

const title = { type: 'object', properties: { documentTitle: { type: 'string', description: 'The text of the HTML title element.' } },
  required: ['documentTitle'], additionalProperties: false };
const jobs = { type: 'object', properties: { jobs: { type: 'array', maxItems: 3, minItems: 3, items: {
  type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } }, required: ['title', 'url'], additionalProperties: false,
} } }, required: ['jobs'], additionalProperties: false };
const extract = [
  ['facebook-offline', fixtures.facebookUrl, fixtures.listingFields],
  ['poshmark-offline', fixtures.poshmarkUrl, fixtures.listingFields],
  ...captured ? [
    ['boxinc-board', 'https://job-boards.greenhouse.io/boxinc', jobs],
    ['togetherai-board', 'https://job-boards.greenhouse.io/togetherai', jobs],
    ['cmgx-board', 'https://jobs.lever.co/cmgx', jobs],
    ['bitgo-board', 'https://job-boards.greenhouse.io/BitGo', jobs],
    ['scaleai-posting', 'https://job-boards.greenhouse.io/scaleai/jobs/4745021005', title],
    ['togetherai-posting', 'https://job-boards.greenhouse.io/togetherai/jobs/5123203007', title],
  ] : [],
  ['scaleai-board', 'https://job-boards.greenhouse.io/scaleai', jobs],
  ['anthropic-board', 'https://job-boards.greenhouse.io/anthropic', jobs],
  ['wealthfront-board', 'https://jobs.lever.co/wealthfront', jobs],
  ['palantir-board', 'https://jobs.lever.co/palantir', jobs],
  ['stripe-careers', 'https://stripe.com/careers/search', title],
  ['ecrater-results', 'https://www.ecrater.com/filter.php?keywords=bike', title],
];
const saved = new Map();
if (captured) {
  for (const [name, url] of extract) {
    const html = await readFile(join(captured, name + '.html'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (html && !fixtures.resolveF8(url)) saved.set(url, html);
  }
}
const first = [
  ['python', 'https://docs.python.org/3/', 'Library reference'],
  ['sqlite', 'https://www.sqlite.org/lang.html', 'SELECT'],
  ['go', 'https://go.dev/doc/', 'A Tour of Go'],
  ['rust', 'https://doc.rust-lang.org/book/', 'Getting Started'],
  ['npm', 'https://docs.npmjs.com/', 'Threats and mitigations'],
  ['git', 'https://git-scm.com/docs', 'git-add'],
  ['gnu-bash', 'https://www.gnu.org/software/bash/manual/', 'Bash Reference Manual'],
  ['postgresql', 'https://www.postgresql.org/docs/current/', 'SQL Commands'],
];
const profile = { ...fixtures.profile, full: 'Taylor Fixture', phone: '4155550143', city: 'San Francisco',
  state: 'California', country: 'United States', authorized: 'Yes', sponsor: 'No', relocate: 'Yes', consent: true };

let running;
async function app(directory) {
  const service = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, verify: null,
    admitNavigation: admit, resolveEntry: url => saved.has(url) ? { html: saved.get(url) } : fixtures.resolveF8(url),
    navigationReplay: () => false,
    sampleExtraction: async (_url, target) => {
      const { html } = await target.navigationSizes();
      await writeFile(join(state, name + '.html'), html);
    } });
  const token = (await readFile(service.tokenPath, 'utf8')).trim();
  running = service;
  return { client: createClient({ baseUrl: service.url, token }), token };
}

async function run(series, id, info, operation) {
  name = id;
  await swapReady();
  try {
    const receipt = await operation();
    await put(series, { name, ...info, ...receipt });
    console.log(name, receipt.status ?? receipt.valid, receipt.modelCalls,
      receipt.view?.heading ?? receipt.stop?.label ?? JSON.stringify(receipt.data ?? ''), receipt.timings?.total.ms,
      receipt.error ?? receipt.gate ?? receipt.model?.error ?? '');
    return receipt;
  } catch (error) {
    await put(series, { name, ...info, error: String(error) });
    console.log(name, String(error));
  }
}

try {
  const { client, token } = await app(state);
  const only = hopperEnv('HOPPER_F8_ONLY');
  if (!only || only === 'extract' || only === 'extract-first') {
    for (const [name, url, schema] of extract) {
      await run('extract', name, { source: url, captured: saved.has(url) }, () => client.extract(url, schema));
    }
    const session = await client.session(fixtures.facebookUrl);
    try { await run('extract', 'facebook-session', { source: fixtures.facebookUrl }, () => session.extract(fixtures.listingFields)); }
    finally { await session.close(); }
  }
  if (!only || only === 'first' || only === 'extract-first') {
    for (const [name, url, title] of first.filter(([name]) => !hopperEnv('HOPPER_F8_FIRST_SITE') || hopperEnv('HOPPER_F8_FIRST_SITE') === name)) {
      await run('first', name, { source: url }, () => client.navigate(url, 'Reach the documentation page for ' + title, { title }));
    }
    if (!hopperEnv('HOPPER_F8_FIRST_SITE')) {
      await run('first', 'bikezap-offline', { source: fixtures.bikeZapUrl },
        () => client.navigate(fixtures.bikeZapUrl, 'Search for "bike" and open the first listing.'));
    }
  }
  if (!only || only === 'do') {
    const dry = await run('do', 'listing-offline', { source: fixtures.listingUrl },
      () => client.do(fixtures.listingUrl, fixtures.listingGoal, fixtures.listing, { schema: fixtures.listingFields }));
    await run('do', 'application-offline', { source: fixtures.applicationUrl },
      () => client.do(fixtures.applicationUrl, fixtures.jobGoal, fixtures.profile));
    if (!captured) {
      await run('do', 'application-live-greenhouse', { source: 'https://job-boards.greenhouse.io/vercel' },
        () => client.do('https://job-boards.greenhouse.io/vercel', fixtures.jobGoal, profile));
      await run('do', 'application-live-lever', { source: 'https://jobs.lever.co/zoox' },
        () => client.do('https://jobs.lever.co/zoox', fixtures.jobGoal, profile));
    }
    if (dry?.runId) {
      const { launch } = await import('../server/browser-adapter.mjs');
      const browser = await launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        await page.goto(running.url + '/#runs/' + dry.runId);
        await page.getByLabel('Local bearer token').fill(token);
        await page.getByRole('button', { name: 'Open', exact: true }).click();
        await page.getByText('Stopped before Publish', { exact: true }).waitFor();
        await page.screenshot({ path: join(out, 'goal-dashboard.png') });
      } finally { await browser.close(); }
    }
  }
} finally {
  await running?.close();
  const log = await readFile(join(state, 'model.log'), 'utf8').catch(() => '');
  const origin = log.match(/listening on http:\/\/127\.0\.0\.1:\d+/)?.[0]?.replace('listening on ', '');
  if (origin) {
    const healthy = await fetch(origin + '/health', { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false);
    await writeFile(join(out, 'model-shutdown.json'), JSON.stringify({ origin, healthy }, null, 2) + '\n');
  }
}

