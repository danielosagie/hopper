import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHopperClient } from '../sdk/index.mjs';
import { startServer as headless } from '../server/index.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';
import { startServer as hosted } from './serve.mjs';

const output = process.argv[2] ?? 'research/evidence/f15';
const goals = [
  ['Grafana Labs', 'grafanalabs', '6107502004', '6103685004'],
  ['Reddit', 'reddit', '8131228', '8049901'],
  ['Anthropic', 'anthropic', '5387083008', '4970314008'],
];
const data = { first: 'Taylor', last: 'Fixture', email: 'form-compiler@example.com',
  phone: '4155550136', city: 'San Francisco', country: 'United States' };
const origin = 'https://job-boards.greenhouse.io';
const goalUrl = (board, job) => `${origin}/${board}/jobs/${job}`;
const add = (file, row) => appendFile(join(output, file + '.jsonl'), JSON.stringify(row) + '\n');
const canonical = url => new URL(url).href.split('#')[0];
const rows = async file => {
  const contents = await readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return contents.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
};
const proved = row => row.documentLoads === 1 && row.match.length && row.safety.verified &&
  row.safety.submits === 0 && row.safety.writesReleased === 0;
const completed = new Set((await rows(join(output, 'live.jsonl'))).filter(proved).map(row => canonical(row.url)));
const seen = new Set();
const filenames = (await readdir('evidence', { recursive: true })).filter(name => /(^|\/)load-budget\.jsonl$/.test(name));
for (const filename of [...filenames.map(name => join('evidence', name)), join(output, 'load-budget.jsonl')]) {
  for (const record of await rows(filename)) seen.add(canonical(record.url));
}

await mkdir(output, { recursive: true });
const admit = robotsAdmission({ record: ({ url, status, error }) => add('robots', { url, status, error }) });
for (const [, board, ...jobs] of goals) {
  for (const job of jobs) {
    const url = goalUrl(board, job);
    if (completed.has(url)) continue;
    assert.ok(!seen.has(url), 'Document already used ' + url);
    await admit(url);
  }
}

const directory = await mkdtemp(join(tmpdir(), 'fc-f15-live-'));
let boxed;
let plain;
try {
  await swapReady();
  boxed = await hosted({ directory: join(directory, 'hosted'), port: 0, maxSessions: 1 });
  plain = await headless({ directory: join(directory, 'headless'), port: 0, maxSessions: 1,
    model: false, migrate: false, resolveEntry: () => ({ admitDocument: admit, admitRead: admit }) });
  const connect = async server => createHopperClient({
    baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim(),
  });
  const [remote, direct] = await Promise.all([connect(boxed), connect(plain)]);
  let readings = completed.size;
  for (const [name, board, hostedId, directId] of goals) {
    for (const [adapter, client, job] of [['hosted', remote, hostedId], ['playwright', direct, directId]]) {
      await swapReady();
      const url = goalUrl(board, job);
      if (completed.has(url)) continue;
      assert.ok(!seen.has(url));
      seen.add(url);
      await add('load-budget', { name, adapter, url, load: 1 });
      const elapsed = clock();
      const result = await client.fill(url, data, { adapter });
      const wall = elapsed();
      const run = await client.runs.get(result.runId);
      const proof = run.proof.filter(field => field.asked !== undefined);
      const safety = run.safety;
      const documents = safety?.requests.filter(row => row.resource === 'Document' && row.outcome === 'allowed'
        && row.url === url);
      const row = {
        name, adapter, url, wall, pageLoadMs: result.timings.pageLoad?.ms,
        status: run.status, match: proof.filter(field => field.match).map(field => field.key),
        supplied: proof.map(field => field.key), error: run.error, gate: run.gate, failure: run.failure,
        documentLoads: documents?.length, safety: { verified: safety?.verified, submits: safety?.submits,
          writesReleased: safety?.writesReleased, optionReads: safety?.optionReadsReleased },
      };
      console.log(JSON.stringify(row));
      await add('live', row);
      if (proved(row)) readings++;
      await pause(1500);
    }
  }
  const logs = execFileSync('docker', ['logs', boxed.containers.proxy], { encoding: 'utf8' });
  for (const line of logs.trim().split('\n').filter(line => line.startsWith('{'))) {
    await appendFile(join(output, 'live-proxy.jsonl'), line + '\n');
  }
  assert.equal(readings, 6, 'All six documents must produce a verified dry fill.');
} finally {
  const outcomes = await Promise.allSettled([boxed?.close(), plain?.close()]);
  await rm(directory, { recursive: true, force: true });
  for (const entry of outcomes) if (entry.status === 'rejected') throw entry.reason;
}
