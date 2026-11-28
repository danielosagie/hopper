import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { clock, swapReady } from '../src/timing.mjs';
import { localBinder } from '../server/model.mjs';

const [revision = 'f10', checkout = '.', selection = 'all'] = process.argv.slice(2);
const root = resolve(checkout);
const loadModule = path => import(pathToFileURL(join(root, path)));
const { startServer } = await loadModule('server/index.mjs');
const { createClient } = await loadModule('sdk/index.mjs');
const { testExtension } = await loadModule('test/support/extension.mjs');
const { offline, resolveOffline } = await loadModule('test/support/offline.mjs');
const fixtures = await loadModule('test/support/f8.mjs');
const output = hopperEnv('HOPPER_F10_EVIDENCE') ?? 'research/evidence/f10';
const directory = await mkdtemp(join(tmpdir(), 'fc-f10-measure-'));
await mkdir(output, { recursive: true });
const save = row => appendFile(join(output, 'timings-' + revision + '.jsonl'), JSON.stringify(row) + '\n');

let service;
let extension;
let baselineModel;
let origin;
async function open(options) {
  const start = clock();
  service = await startServer({ directory: join(directory, options.model === false ? 'fixtures' : 'goals'), port: 0,
    maxSessions: 2, migrate: false, verify: null, ...options });
  return { started: start(), client: createClient({ baseUrl: service.url,
    token: (await readFile(service.tokenPath, 'utf8')).trim() }) };
}
try {
  const measureFixtures = selection !== 'goals';
  const measureGoals = !['fixtures', 'fence'].includes(selection);
  if (measureFixtures) {
    const jquery = { url: 'https://fixture.invalid/jqueryui', data: { date: '2026-12-08' }, expected: 1 };
    jquery.entry = { url: jquery.url, id: 'custom-jqueryui', family: 'custom', fixture: 'jqueryui',
      html: await readFile(join(root, 'fixtures/jqueryui-offline.html'), 'utf8') };
    const { client } = await open({ model: false, resolveEntry: url => url === jquery.url ? jquery.entry : resolveOffline(url) });
    extension = await testExtension(service);
    const adapters = ['playwright', 'extension'];
    const loops = selection === 'fence' ? 0 : selection === 'profile' ? 1 : 6;
    const entries = selection === 'profile' ? offline.filter(item => item.entry.fixture === 'poshmark') : [...offline, jquery];
    for (const adapter of adapters) {
      for (let round = 0; round < loops; round++) {
        for (const item of entries) {
          await swapReady();
          const start = clock();
          const result = await client.fill(item.url, item.data, { adapter });
          const wall = start();
          const trace = await client.runs.get(result.runId);
          assert.equal(trace.safety.verified, true, JSON.stringify({ adapter, fixture: item.entry.fixture, error: trace.error, safety: trace.safety }));
          assert.equal(trace.safety.writesReleased, 0);
          assert.equal(trace.safety.commitClicks, 0);
          assert.equal(trace.safety.submits, 0);
          await save({ name: 'fill', revision, adapter, round, fixture: item.entry.fixture, wall,
            timings: trace.timings, matched: result.proof.filter(field => field.match).length,
            expected: item.expected - Number(item.entry.fixture === 'facebook'),
            missing: result.proof.filter(field => field.asked !== undefined && !field.match).map(field => ({ label: field.label, reason: field.reason })),
            cache: result.cache, modelCalls: trace.rounds?.length ?? 0, browserProfile: trace.browserProfile,
            screenshot: trace.steps.at(-1)?.screenshot?.timing, audit: trace.safety });
        }
      }
    }
    if (selection === 'fence') {
      origin = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        response.end('<form><label>Email <input name="email" required></label><button type="submit">Submit</button></form>');
      });
      await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${origin.address().port}/form`;
      for (const adapter of adapters) {
        for (let round = 0; round < 6; round++) {
          const start = clock();
          const result = await client.fill(url, { email: 'test@example.test' }, { adapter });
          const wall = start();
          const trace = await client.runs.get(result.runId);
          assert.equal(result.proof[0]?.match, true);
          assert.equal(trace.safety.verified, true);
          assert.equal(trace.safety.writesReleased, 0);
          assert.ok(trace.safety.requests.some(row => row.url === url && row.outcome === 'allowed'));
          await save({ name: 'read-fence', revision, adapter, round, wall, timings: trace.timings,
            browserProfile: trace.browserProfile, audit: trace.safety });
        }
      }
    }
    if (revision === 'f10' && selection !== 'profile') {
      for (let round = 0; round < 8; round++) {
        const start = clock();
        const session = await client.session(offline[round % offline.length].url);
        assert.ok(session.initialView.fingerprint);
        await save({ name: 'read', wall: start(), timings: session.initialView.timings, runId: session.id });
        await session.close();
      }
    }
    await extension.close();
    extension = undefined;
    await service.close();
    service = undefined;
  }
  if (measureGoals && selection !== 'profile') {
    const fillUrl = 'https://fixture.invalid/release-note';
    const fillFixture = { html: `<h1>Release note</h1><form>
      <label for="note">Release note text</label><textarea id="note" name="note" required></textarea>
      <button type="submit">Submit</button></form>` };
    const options = { resolveEntry: url => url === fillUrl ? fillFixture : fixtures.resolveF8(url) };
    if (revision !== 'f10') {
      baselineModel = localBinder(directory);
      await baselineModel.warm();
      assert.equal(baselineModel.health().status, 'ready');
      options.ask = baselineModel.ask;
    }
    const { client, started } = await open(options);
    await service.modelReady;
    if (client.health) await save({ name: 'service-start', started, ...await client.health() });
    async function measure(name, operation, assertResult) {
      await swapReady();
      const start = clock();
      const result = await operation();
      const wall = start();
      assertResult(result);
      await save({ name, revision, wall, ...result });
      return result;
    }
    const validExtract = result => assert.equal(result.valid, true, result.error ?? result.model?.error);
    await measure('first-extract', () => client.extract(fixtures.facebookUrl, fixtures.listingFields), validExtract);
    if (revision === 'f10') {
      for (const [name, note, calls] of [['cold-model-fill', 'Synthetic draft note', 1], ['cached-model-fill', 'Updated fixture note', 0]]) {
        const run = await measure(name, () => client.fill(fillUrl, { note }), result => {
          assert.equal(result.proof[0]?.onPage, note, JSON.stringify(result.proof));
          assert.equal(result.proof[0]?.match, true);
        });
        const trace = await client.runs.get(run.runId);
        assert.equal(trace.rounds.length, calls);
        await save({ name: name + '-trace', runId: run.runId, rounds: trace.rounds, safety: trace.safety });
      }
    }
    for (let round = 0; round < 5; round++) {
      const schema = structuredClone(fixtures.listingFields);
      schema.properties.price.description = 'Listing price in dollars. Sample ' + round;
      const extract = await measure('warm-model-cold-extract',
        () => client.extract(fixtures.facebookUrl, schema), validExtract);
      assert.equal(extract.modelCalls, 1);
      const replay = await measure('warm-extract', () => client.extract(fixtures.poshmarkUrl, schema), validExtract);
      assert.equal(replay.modelCalls, 0);
      if (round === 0 || revision === 'f10') {
        await measure(round === 0 ? 'cold-navigation' : 'warm-navigation',
          () => client.navigate(fixtures.applicationUrl, fixtures.jobGoal),
          result => assert.equal(result.reached, true, result.error));
      }
      schema.properties.price.description = 'Review price in dollars. Sample ' + round;
      await measure('warm-model-listing', () => client.do(fixtures.listingUrl, fixtures.listingGoal, fixtures.listing, { schema }), result => {
        assert.equal(result.stop?.label, 'Publish', result.error);
        assert.equal(result.status, 'passed', result.error);
        assert.equal(result.modelCalls, 1);
      });
    }
  }
} finally {
  await extension?.close();
  await service?.close();
  await baselineModel?.stop();
  if (origin) await new Promise(resolve => origin.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
