import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { readUrl } from '../src/navigation-guard.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';

const output = hopperEnv('HOPPER_F10_EVIDENCE') ?? 'research/evidence/f10';
const cases = hopperEnv('HOPPER_LIVE_CASES') ? JSON.parse(await readFile(hopperEnv('HOPPER_LIVE_CASES'), 'utf8')) : [
  ['Vercel', 'greenhouse', 'https://job-boards.greenhouse.io/vercel/jobs/6270483004'],
  ['Wealthfront', 'lever', 'https://jobs.lever.co/wealthfront/eccc8bc6-81e4-4d43-af11-b246ba28c56e/apply'],
  ['Figma', 'greenhouse', 'https://job-boards.greenhouse.io/figma/jobs/6233040004'],
  ['Palantir', 'lever', 'https://jobs.lever.co/palantir/d33e0c31-ac7e-4f57-ba74-36f2df6ae2f5/apply'],
  ['Discord', 'greenhouse', 'https://job-boards.greenhouse.io/discord/jobs/8703614002'],
  ['Zoox', 'lever', 'https://jobs.lever.co/zoox/7e395094-feb1-49c1-bc74-009a2074d686/apply'],
  ['Scale AI', 'greenhouse', 'https://job-boards.greenhouse.io/scaleai/jobs/4674863005'],
  ['CMG', 'lever', 'https://jobs.lever.co/cmgx/5d553a6c-dacd-4850-a832-f2579d8f1e83/apply'],
  ['TargetQA', 'practice', 'https://targetqa.com/automation-practice-form'],
  ['MDN', 'practice', 'https://mdn.github.io/learning-area/html/forms/your-first-HTML-form/first-form.html'],
];
const profile = { ...JSON.parse(await readFile('fixtures/profile.json', 'utf8')),
  first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com' };
const practice = { TargetQA: { first: profile.first, last: profile.last, full: profile.full, email: profile.email,
  phone: profile.phone, company: profile.company, country: profile.country, city: profile.city, website: profile.website },
  MDN: { full: profile.full, email: profile.email, message: 'Synthetic example message' } };

await mkdir(output, { recursive: true });
const add = (file, row) => appendFile(join(output, file + '.jsonl'), JSON.stringify(row) + '\n');
const seen = new Set();
for (const file of new Set(['research/evidence/load-budget.jsonl', ...['f2', 'f4', 'f5', 'f7', 'f8', 'f9', 'f10', 'f11'].map(lane =>
  'research/evidence/' + lane + '/load-budget.jsonl'), join(output, 'load-budget.jsonl')])) {
  const contents = await readFile(file, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return ''; });
  for (const line of contents.trim().split('\n').filter(Boolean)) {
    const { url } = JSON.parse(line);
    const canonical = new URL(url);
    canonical.hash = '';
    seen.add(canonical.href);
  }
}
const admit = robotsAdmission({ record: row => add('robots', { ...row,
  text: /^\s*</.test(row.text ?? '') ? undefined : row.text }) });
const directory = await mkdtemp(join(tmpdir(), 'fc-f10-live-'));
let server;
let active;
try {
  server = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, verify: null,
    async admitNavigation(url, resource) {
      if (!resource && (url !== active.url || seen.has(url))) throw Error('One fresh document per dry goal');
      await admit(url);
      if (!resource) {
        seen.add(url);
        await add('load-budget', { url, name: active.name, load: 1 });
        return { load: 1 };
      }
    },
  });
  const client = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  await server.modelReady;
  const health = await client.health();
  assert.equal(health.model.status, 'ready');
  await add('live-model', health);
  const selected = process.argv.slice(2);
  for (const [name, family, url] of cases) {
    if (seen.has(url) || selected.length && !selected.includes(name)) continue;
    assert.ok(readUrl(url));
    active = { name, family, url };
    await swapReady();
    await admit(url);
    const data = practice[name] ?? profile;
    const elapsed = clock();
    let receipt;
    try {
      const run = await client.do(url, 'Fill this form and stop before submit.', data);
      const wall = elapsed();
      const trace = await client.runs.get(run.runId);
      const pickers = trace.steps.flatMap(step => step.actions).filter(action => action.picker || action.error)
        .map(({ id, key, picker, error }) => ({ id, key, picker, error }));
      receipt = { ...active, data, ...run, wall, pickers };
    } catch (error) {
      receipt = { ...active, data, wall: elapsed(), error: String(error) };
    }
    await add('live', receipt);
    console.log(name, receipt.stop?.label, receipt.proof?.filter(field => field.match).length,
      receipt.proof?.filter(field => field.asked !== undefined).length, receipt.wall.ms, receipt.error ?? receipt.gate ?? '');
    await pause(1200);
  }
} finally {
  await server?.close();
  await rm(directory, { recursive: true, force: true });
}
