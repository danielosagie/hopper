import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { openStore } from '../server/store.mjs';
import { readyFixture } from './support/ready-fixture.mjs';

const verificationTest = readyFixture(async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-verify-test-'));
  const html = '<form><label>Where can we see what you built?<input required></label></form>';
  let app;
  let checks = 0;
  let calls = 0;
  let allow;
  const release = new Promise(resolve => { allow = resolve; });
  const answer = (schema, key) => ({ bindings: Object.fromEntries(Object.keys(schema.properties).map(id => [id, key])) });
  const start = async () => {
    app = await startServer({ directory, port: 0, migrate: false, model: false, resolveEntry: () => ({ html }),
      ask: async (_input, schema) => { calls++; return answer(schema, 'github'); },
      verify: async (_input, schema) => { checks++; await release; return answer(schema, 'website'); } });
    return createClient({ baseUrl: app.url, token: (await readFile(app.tokenPath, 'utf8')).trim() });
  };
  t.after(async () => { allow(); await app?.close(); await rm(directory, { recursive: true, force: true }); });
  return {
    client: await start(),
    async verify() { allow(); await app.service.waitForVerification(); },
    async restart() { await app.close(); return start(); },
    counts: () => ({ calls, checks }),
  };
});

verificationTest('HTTP returns the fast binding and the next visit uses the persisted correction', { timeout: 25000 },
  async ({ client, verify, restart, counts }) => {
  const url = 'https://health.fixture.test/verify';
  const data = { github: 'https://example.com/code', website: 'https://example.com/portfolio' };
  const first = await client.fill(url, data);
  assert.equal(first.proof[0].onPage, data.github);
  assert.equal((await client.sites.get('health.fixture.test')).oldestUnverified.question, 'Where can we see what you built?');
  await verify();
  const health = await client.sites.get('health.fixture.test');
  assert.deepEqual(health.states, { fast: 0, verified: 0, corrected: 1 });
  assert.equal(health.oldestUnverified, null);
  assert.equal(health.bindings[0].verification.fast, 'github');
  assert.equal(health.bindings[0].verification.opus, 'website');
  assert.ok(health.bindings[0].verification.reason);
  assert.equal(health.planVersions.length, 2);

  const restarted = await restart();
  const replay = await restarted.fill(url, data);
  assert.equal(replay.proof[0].onPage, data.website, JSON.stringify(replay));
  assert.equal(replay.cache.whole, true);
  assert.deepEqual(counts(), { calls: 1, checks: 1 });
});

test('repairs a replay value mismatch in its own section and keeps the failed receipt', { timeout: 25000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-repair-test-'));
  const url = 'https://health.fixture.test/repair';
  const data = { email: 'fake@example.com', github: 'https://example.com/code' };
  const form = '<form><label>Email<input name="email" type="email" required></label><label>GitHub<input name="github"></label></form>';
  let html = form;
  const app = await startServer({ directory, port: 0, model: false, migrate: false,
    resolveEntry: () => ({ html }),
    ask: async () => assert.fail('Both sections bind by rule') });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const client = createClient({ baseUrl: app.url, token: (await readFile(app.tokenPath, 'utf8')).trim() });
  const cold = await client.fill(url, data);
  assert.equal(cold.proof.filter(row => row.match).length, 2);
  html = form + '<script>document.querySelector("[name=email]").addEventListener("input", e => e.target.value = "fake@wrong.test", {once:true});</script>';
  const replay = await client.fill(url, data);
  assert.equal(replay.proof.filter(row => row.match).length, 2);
  assert.equal(replay.repairs.length, 1);
  const [repair] = replay.repairs;
  assert.equal(repair.status, 'repaired');
  assert.equal(repair.section, 'applicant');
  assert.equal(repair.failed.proof.onPage, 'fake@wrong.test');
  assert.equal(repair.modelCalls, 0);
  const trace = await client.runs.get(replay.runId);
  assert.equal(trace.steps.flatMap(step => step.actions).filter(action => action.key === 'github').length, 1);

  html = html.replace(', {once:true}', '');
  const broken = await client.fill(url, data);
  assert.equal(broken.repairs[0].status, 'broken', JSON.stringify(broken));
  const health = await client.sites.get('health.fixture.test');
  assert.equal(health.planVersions.length, 2);
  assert.equal(health.repairs[0].status, 'broken');
  assert.equal(health.forms[0].repairs.length, 2);
});

test('the health denominator uses the latest 50 completed fills', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-health-window-'));
  const store = openStore(directory, { migrate: false });
  const host = 'health.window.test';
  try {
    for (let i = 0; i < 55; i++) {
      const id = String(i);
      const startedAt = new Date(i * 1000).toISOString();
      store.create({ id, host, kind: 'fill', startedAt, url: 'https://' + host });
      store.save(id, { host, fingerprint: 'form', status: i < 5 ? 'error' : 'passed', totalMs: i, metadata: {}, trace: {} });
    }
    const health = store.site(host);
    assert.equal(health.runCount, 50);
    assert.equal(health.passRate, 1);
    assert.equal(health.forms[0].runCount, 50);
    assert.equal(health.forms[0].passRate, 1);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});
