import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { navigationFence } from '../src/navigation-guard.mjs';
import { cityLocation } from '../src/prove.mjs';
import { clock, pause } from '../src/timing.mjs';
import { applicationUrl, facebookUrl, jobGoal, listingFields, profile, resolveF8 } from './support/f8.mjs';

async function serverFor(t, settings) {
  const directory = await mkdtemp(join(tmpdir(), 'fc-f10-test-'));
  let server;
  t.after(async () => {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  });
  server = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, model: false, resolveEntry: resolveF8, ...settings });
  return { server, client: createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() }) };
}

test('the service warms one model, gates work during startup and replaces a crashed process', async t => {
  const weights = await mkdtemp(join(tmpdir(), 'fc-f10-fake-weights-'));
  const prior = process.env.HOPPER_LLAMA_HOME;
  process.env.HOPPER_LLAMA_HOME = weights;
  await writeFile(join(weights, 'model.gguf'), '');
  t.after(async () => {
    if (prior === undefined) delete process.env.HOPPER_LLAMA_HOME;
    else process.env.HOPPER_LLAMA_HOME = prior;
    await rm(weights, { recursive: true, force: true });
  });
  const started = Promise.withResolvers();
  const boot = Promise.withResolvers();
  const exited = Promise.withResolvers();
  const stops = [];
  let starts = 0;
  const { server, client } = await serverFor(t, { model: true, verify: null, async startModel({ signal }) {
    const index = ++starts;
    if (index === 1) {
      started.resolve();
      await Promise.race([boot.promise, new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))]);
    }
    return { timing: { timing: clock()() }, exited: index === 1 ? exited.promise : new Promise(() => {}),
      stop: async () => { stops.push(index); } };
  } });
  await started.promise;
  assert.equal((await client.health()).model.status, 'starting');
  await assert.rejects(client.do(applicationUrl, jobGoal, profile), { status: 503, code: 'model_loading' });
  assert.equal((await client.runs.list()).runs.length, 0);
  boot.resolve();
  await server.modelReady;
  assert.equal((await client.health()).model.status, 'ready');
  assert.equal(starts, 1);
  exited.resolve(1);
  assert.equal((await client.health()).model.status, 'reloading');
  await assert.rejects(client.extract(facebookUrl, listingFields), { status: 503, code: 'model_loading' });
  const deadline = Date.now() + 3000;
  let health;
  do {
    await pause(20);
    ({ model: health } = await client.health());
  } while (health.status !== 'ready' && Date.now() < deadline);
  assert.equal(health.status, 'ready');
  assert.equal(health.restarts, 1);
  await server.close();
  assert.deepEqual(stops, [1, 2]);
});

test('dry goals rebind a replaced field, save proved plans, and replay them against the live controls', async t => {
  const url = 'https://fixture.invalid/replaced';
  const html = `<form><label>First name <input id="first" autocomplete="given-name" required></label>
    <label>Last name <input id="last" autocomplete="family-name" required></label>
    <button type="submit">Submit</button></form>
    <script>document.querySelector('#first').addEventListener('change', () => {
      const old = document.querySelector('#last');
      old.replaceWith(old.cloneNode());
    });</script>`;
  const { client } = await serverFor(t, { resolveEntry: () => ({ html }) });
  for (const replay of [false, true]) {
    const result = await client.do(url, 'Fill this form and stop before submit.', { first: 'Taylor', last: replay ? 'Second' : 'Fixture' });
    assert.equal(result.status, 'passed', JSON.stringify(result.proof));
    assert.equal(result.cache[0].whole, replay);
    assert.equal(result.proof.length, 2);
    assert.equal(result.proof.find(row => row.key === 'last').onPage, replay ? 'Second' : 'Fixture');
    assert.equal(result.safety.submits, 0);
  }
  assert.equal((await client.runs.list({ kind: 'do' })).runs.length, 2);
});

test('extract returns and persists independent URL and session run receipts', async t => {
  const { client } = await serverFor(t, { ask(_prompt, schema) {
    return { bindings: Object.fromEntries(Object.keys(schema.properties).map((id, i) => [id, [1, 3, 2][i]])) };
  } });
  const fromUrl = await client.extract(facebookUrl, listingFields);
  const session = await client.session(facebookUrl);
  const fromSession = await session.extract(listingFields);
  await session.close();
  assert.notEqual(fromUrl.runId, fromSession.runId);
  const { runs } = await client.runs.list({ kind: 'extract' });
  assert.deepEqual(new Set(runs.map(run => run.id)), new Set([fromUrl.runId, fromSession.runId]));
  for (const saved of [fromUrl, fromSession]) {
    const run = await client.runs.get(saved.runId);
    assert.equal(run.kind, 'extract');
    assert.deepEqual(run.proof, saved.proof);
    assert.equal(run.steps[0].phase, 'extract');
  }
});

test('a frozen navigation releases only a single recorded top-frame picker lookup', async () => {
  let intercept;
  const admitted = [];
  const released = [];
  const main = {};
  const context = { route: async (_pattern, callback) => { intercept = callback; } };
  const page = { mainFrame: () => main, url: () => 'about:blank', goto: async () => ({ status: () => 200 }) };
  const nav = await navigationFence(context, page, {}, { admit: async url => admitted.push(url) });
  await nav.load('https://jobs.lever.co/fixture/aabbccdd-abcd-abcd-abcd-000000000001/apply');
  nav.freeze();
  const location = 'https://jobs.lever.co/searchLocations?text=San+Francisco';
  const email = 'https://jobs.lever.co/searchLocations?text=sample%40example.com';
  const make = (url, frame = main, method = 'GET') => {
    const request = { url: () => url, frame: () => frame, method: () => method, resourceType: () => 'xhr',
      headers: () => ({}), postData: () => method === 'POST' ? '{}' : undefined, isNavigationRequest: () => false };
    return { request: () => request, abort: async () => {}, fulfill: async () => {}, fetch: async () => {
      released.push(url);
      return { status: () => 200, headers: () => ({}), dispose: async () => {} };
    } };
  };
  await intercept(make(location));
  nav.recordOptionQuery('sample@example.com');
  await intercept(make(email));
  nav.recordOptionQuery('San Francisco');
  await intercept(make(location, {}));
  await intercept(make(location + '&extra=ignored'));
  await intercept(make(location, main, 'POST'));
  await intercept(make(location.replace('San+Francisco', 'Seattle')));
  await intercept(make(location));
  await intercept(make(location));
  assert.deepEqual(released, [location]);
  assert.deepEqual(admitted, ['https://jobs.lever.co/fixture/aabbccdd-abcd-abcd-abcd-000000000001/apply']);
  assert.equal(nav.optionReads().filter(row => row.outcome === 'response').length, 1);
  assert.equal(cityLocation('San Francisco', { city: 'San Francisco', state: 'California', country: 'United States' }),
    'San Francisco, California, United States');
});
