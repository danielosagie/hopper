import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, swapReady } from '../src/timing.mjs';
import { launchExtension } from './support/extension.mjs';
import { campaignLoads } from './campaign-loads.mjs';

const out = 'research/evidence/f21/parity';
await mkdir(out, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'fc-f21-parity-'));
const read = async path => JSON.parse(await readFile(path));
const log = (file, row) => appendFile(join(out, file), JSON.stringify(row) + '\n');
const loads = await campaignLoads(join(out, 'load-budget.jsonl'));
const candidates = (await read('research/evidence/f20/initial.json')).roles;
const original = (await read('research/evidence/f18/final/cases.json')).filter(role => role.matrix);
const task = await read('research/evidence/f21/task.json');
const profile = Object.fromEntries(Object.entries(task.profile).filter(([key]) => !['skills', 'years', 'title'].includes(key)));
const from = (company, pattern) => {
  const role = candidates.find(row => row.company === company && pattern.test(row.title) && !loads.used(row.url));
  assert.ok(role, company);
  return { company, title: role.title, url: role.url };
};
const previous = await read(join(out, 'cases.json')).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
const cases = previous ?? [
  from('Discord', /./), from('Grafana Labs', /Solutions Engineer/),
  from('Figma', /Software Engineer/), from('spotify', /Senior Backend Engineer/), from('ro', /Senior Backend Engineer/),
];
if (!previous) await writeFile(join(out, 'cases.json'), JSON.stringify(cases, null, 2) + '\n');
if (!previous) for (const role of cases) assert.equal(loads.used(role.url), 0);
assert.ok(original.every(role => loads.used(role.url) >= 3), 'Check the original budget before choosing substitutes');
const offlineLocationResponses = await read(join(out, 'location-responses.json'));
const admit = robotsAdmission({ record: ({ url, status, error }) => log('robots.jsonl', { url, status, error }) });
let server, extension;
try {
  server = await startServer({
    directory: scratch, port: 0, maxSessions: 1, model: false, offlineLocationResponses,
    resolveEntry: async url => ({
      admitRead: admit,
      async admitDocument(raw) {
        assert.equal(raw.split('#')[0], url.split('#')[0], 'Unexpected top-level navigation');
        await admit(raw);
      },
    }),
  });
  extension = await launchExtension({ headed: true, developerMode: true });
  const port = new URL(server.url).port;
  const token = (await readFile(server.pairingTokenPath, 'utf8')).trim();
  assert.equal(await extension.pair(port, token, { hosts: [...new Set(cases.map(row => new URL(row.url).hostname))].join(', ') }), 'Paired.');
  const client = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  for (const role of cases) {
    for (const adapter of ['playwright', 'extension']) {
      await swapReady();
      await admit(role.url);
      await loads.reserve(role.url, { adapter });
      const elapsed = clock();
      const result = await client.fill(role.url, profile, { adapter });
      const { proof, safety, steps, error, gate } = await client.runs.get(result.runId);
      const location = proof.filter(row => ['city', 'location'].includes(row.key));
      const boundary = steps.at(-1)?.view?.json?.find(row => row.visible && row.commit && row.kind === 'button' && /^submit\b/i.test(row.label))?.label;
      await log('results.jsonl', { ...role, adapter, proof, location, safety, boundary, error, gate, elapsed: elapsed() });
      assert.equal(safety.verified, true, role.url);
      for (const key of ['commitClicks', 'submits', 'writesReleased']) assert.equal(safety[key], 0, key);
      if (adapter === 'extension') {
        assert.equal(safety.optionReadsReleased, 0);
        assert.equal(safety.requests.filter(row => row.frozen && row.outcome === 'allowed').length, 0);
      }
      console.log(role.company, adapter, proof.filter(row => row.match).length,
        proof.filter(row => row.asked !== undefined).length, location.map(row => row.onPage), boundary ?? gate ?? error);
    }
  }
} finally {
  await extension?.close();
  await server?.close();
  await rm(scratch, { recursive: true, force: true });
}
