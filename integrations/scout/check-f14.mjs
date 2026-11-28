import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fakeOptions, fakeProfile } from './fixture.mjs';
import { fromScoutProfile, toScoutQuestions } from './index.mjs';
import { robotsAdmission } from '../../src/robots.mjs';
import { clock, swapReady } from '../../src/timing.mjs';

const [enginePath, outputPath] = process.argv.slice(2).map(path => resolve(path));
assert.ok(enginePath && outputPath, 'Pass the F14 checkout and a fresh output directory.');
const engine = pathToFileURL(enginePath + '/');
const { startServer } = await import(new URL('server/index.mjs', engine));
const artifacts = join(enginePath, 'evidence');
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const selected = [
  ...(await readJson(join(artifacts, 'f14/cases.json'))).slice(0, 16),
  ...(await readJson(join(artifacts, 'f14/extra-cases.json')))
    .filter(row => ['NanoTemper', 'Pinpoint', 'Tellent Customer Success', 'Torus'].includes(row.name)),
];
assert.equal(selected.length, 20);
const key = raw => {
  const url = new URL(raw);
  url.hash = '';
  return url.href;
};
const counted = new Map();
const budgetFiles = (await readdir(artifacts, { recursive: true }))
  .filter(file => file.endsWith('load-budget.jsonl')).map(file => join(artifacts, file));
budgetFiles.push(fileURLToPath(new URL('../../research/evidence/f16/load-budget.jsonl', import.meta.url)), join(outputPath, 'load-budget.jsonl'));
for (const file of new Set(budgetFiles)) {
  const log = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  for (const line of log.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.url) counted.set(key(row.url), (counted.get(key(row.url)) ?? 0) + 1);
  }
}
const out = (name, row) => appendFile(join(outputPath, name + '.jsonl'), JSON.stringify(row) + '\n');
const admit = robotsAdmission({ record: row => out('scout-robots', { url: row.url, status: row.status, error: row.error }) });
const { createClient } = await import(new URL('sdk/index.mjs', engine));
const data = fromScoutProfile(fakeProfile, fakeOptions);
const directory = await mkdtemp(join(tmpdir(), 'fc-f16-scout-'));
let active;
let service;
let unsafe = false;
try {
  service = await startServer({
    directory, port: 0, model: false, maxSessions: 1, navigationReplay: () => false,
    async admitNavigation(raw, resource) {
      const url = key(raw);
      if (/scout|convex|clerk|anorha/i.test(new URL(url).hostname)) throw Error('Outside the application systems.');
      if (!resource && (url !== active || (counted.get(url) ?? 0) >= 3)) throw Error('Outside this run\'s one-document allowance.');
      await admit(raw);
      if (resource) return;
      const load = (counted.get(url) ?? 0) + 1;
      counted.set(url, load);
      await out('load-budget', { url, load, engine: 'scout-profile-fc' });
      return { load };
    },
  });
  const fc = createClient({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() });
  for (const entry of selected) {
    await swapReady();
    active = key(entry.url);
    const elapsed = clock();
    let row = { ...entry };
    if ((counted.get(active) ?? 0) >= 3) {
      await out('scout-do', { ...row, status: 'load_limit' });
      continue;
    }
    try {
      const receipt = await fc.do(entry.url, 'Fill this form and stop before submit.', data);
      const { verified, documents, commitClicks, submits, writesReleased, blockedFormSubmits } = receipt.safety;
      row = { ...row, runId: receipt.runId, status: receipt.status, error: receipt.error, gate: receipt.gate,
        stop: receipt.stop?.label, modelCalls: receipt.modelCalls,
        proof: receipt.proof.map(({ field, key, kind, label, asked, onPage, match, reason }) =>
          ({ field: field ?? label, key, kind, asked, onPage: asked === undefined ? undefined : onPage, match, reason })),
        needs: receipt.needs, scoutQuestions: toScoutQuestions(receipt.needs),
        safety: { verified, documents, commitClicks, submits, writesReleased, blockedFormSubmits } };
      unsafe = !verified || [commitClicks, submits, writesReleased].some(value => value !== 0);
    } catch (error) {
      unsafe = true;
      row.error = String(error);
    }
    await out('scout-do', { ...row, wall: elapsed() });
    console.log(entry.name + ' ' + (row.status ?? row.error));
    if (unsafe) break;
  }
  assert.equal(unsafe, false, 'A run did not verify zero clicks, submits and released writes.');
} finally {
  await service?.close();
  await rm(directory, { recursive: true, force: true });
}
