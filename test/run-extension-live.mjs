import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { clock, swapReady } from '../src/timing.mjs';
import { testExtension } from './support/extension.mjs';

const [output, ...urls] = process.argv.slice(2);
assert.ok(output && urls.length === 2 && new Set(urls).size === 2, 'Provide an output file and two different public form URLs.');
const profile = JSON.parse(await readFile(new URL('../fixtures/profile.json', import.meta.url), 'utf8'));
const directory = await mkdtemp(join(tmpdir(), 'fc-extension-live-'));
const report = { adapter: 'extension', mode: 'headless full Chromium, persistent test profile', startedAt: new Date().toISOString(),
  runs: urls.map(url => ({ url, attempts: 0 })) };
let service;
let extension;
const save = options => writeFile(output, JSON.stringify(report, null, 2) + '\n', options);
try {
  await save({ flag: 'wx' });
  service = await startServer({ directory, port: 0, model: false, maxSessions: 1 });
  extension = await testExtension(service);
  report.browser = extension.browser;
  const fc = createClient({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() });
  for (const row of report.runs) {
    await swapReady();
    row.attempts++;
    await save();
    const stop = clock();
    try {
      const result = await fc.fill(row.url, profile, { adapter: 'extension' });
      row.http = stop();
      const { id, status, proof, needs, gate, error, failure, navigation, safety, fingerprint, timings } = await fc.runs.get(result.runId);
      Object.assign(row, { id, status, proof, needs, gate, error, failure, navigation, safety, fingerprint, timings });
    } catch (error) { row.error = String(error); }
    await save();
  }
  for (const row of report.runs) assert.equal(row.safety?.verified, true, row.url);
} finally {
  await service?.close();
  await extension?.close();
  await rm(directory, { recursive: true, force: true });
}
