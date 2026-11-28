import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';

const evidence = process.argv[2] ?? 'research/evidence/f9';
const urls = [
  'https://job-boards.greenhouse.io/embed/job_app?for=figma&token=6216211004',
  'https://jobs.lever.co/wealthfront/02a09f4e-7de6-4251-a5ea-674398d0a708/apply',
  'https://jobs.lever.co/zoox/5569d46e-0af8-4f07-93ea-b635c7403f7d/apply',
];
const data = JSON.parse(await readFile('fixtures/profile.json', 'utf8'));
const counts = new Map();
const lines = async file => (await readFile(file, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
})).split('\n').filter(Boolean).map(JSON.parse);
const output = (file, row) => appendFile(join(evidence, file + '.jsonl'), JSON.stringify(row) + '\n');
await mkdir(evidence, { recursive: true });
const ledger = join(evidence, 'load-budget.jsonl');
const existing = await lines(ledger);
for (const file of ['research/evidence/load-budget.jsonl', ...['f2', 'f4', 'f5', 'f7', 'f8'].map(lane => 'research/evidence/' + lane + '/load-budget.jsonl'), ledger]) {
  for (const { url, load } of await lines(file)) counts.set(url, Math.max(counts.get(url) ?? 0, load));
}
const check = robotsAdmission({ record: row => output('robots', { url: row.url, status: row.status, error: row.error }) });
const directory = await mkdtemp(join(tmpdir(), 'fc-f9-live-'));
let server;
try {
  server = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, verify: null,
    resolveEntry: entry => ({
      async admitDocument(url) {
        // This run may fetch just the selected document. Refuse redirects and replays.
        if (url !== entry || !urls.includes(url) || existing.some(row => row.url === url)) throw Error('One document per live run');
        await check(url);
        const load = (counts.get(url) ?? 0) + 1;
        if (load > 3) throw Error('Three-load limit for ' + url);
        const row = { url, load };
        counts.set(url, load);
        existing.push(row);
        await output('load-budget', row);
      },
      async admitRead(url) { await check(url); },
    }),
  });
  const client = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  for (const url of urls) {
    if (existing.some(row => row.url === url)) continue;
    await swapReady();
    const elapsed = clock();
    let report;
    try {
      const { runId } = await client.fill(url, data);
      const { steps, ...receipt } = await client.runs.get(runId);
      report = { ...receipt, load: counts.get(url), wall: elapsed() };
    } catch (error) {
      report = { url, error: String(error), wall: elapsed() };
    }
    await output('live', report);
    console.log(url, report.status, report.proof?.filter(field => field.match).length, report.wall.ms, report.error ?? report.gate ?? '');
    await pause(1000);
  }
} finally {
  await server?.close();
  await rm(directory, { recursive: true, force: true });
}
