import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createHopperClient } from '../sdk/index.mjs';
import { startServer as headless } from '../server/index.mjs';
import { clock, swapReady } from '../src/timing.mjs';
import { modelFixture, offline, resolveEntry } from './offline.mjs';
import { probes } from './probe.mjs';
import { startServer as hosted } from './serve.mjs';

const docker = promisify(execFile);
const output = process.argv[2] ?? 'research/evidence/f15';
await mkdir(output, { recursive: true });
const records = text => text.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
const save = (name, data) => writeFile(join(output, name + '.json'), JSON.stringify(data, null, 2) + '\n');
const spec = new Map([
  ['image', ['/receive-image', 'frozen']], ['beacon', ['/receive-beacon', 'method-or-body']],
  ['websocket', ['/receive-websocket', 'protocol-upgrade']], ['prefetch', ['/receive-prefetch', 'speculative-read']],
  ['iframe', ['/receive-frame', 'frozen']], ['worker', ['/worker-fixture.js', 'worker']],
  ['pagehide', ['/receive-pagehide', 'method-or-body']],
]);
const directory = await mkdtemp(join(tmpdir(), 'fc-f15-verify-'));
let isolated;
let local;
const call = async (...args) => (await docker('docker', args, { maxBuffer: 12 * 1024 * 1024 })).stdout;
const logs = async name => records(await call('logs', name));
try {
  await swapReady();
  isolated = await hosted({ directory: join(directory, 'hosted'), port: 0, maxSessions: 2, fixtures: true });
  local = await headless({ directory: join(directory, 'headless'), port: 0, maxSessions: 1, model: false, resolveEntry });
  const connect = async server => createHopperClient({
    baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim(),
  });
  const [remote, direct] = await Promise.all([connect(isolated), connect(local)]);
  await isolated.modelReady;
  const healthResponse = await fetch(isolated.url + '/v1/health', {
    headers: { Authorization: 'Bearer ' + (await readFile(isolated.tokenPath, 'utf8')).trim() },
  });
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.model.status, 'ready');
  const { browser, proxy, origin } = isolated.containers;
  const inspection = JSON.parse(await call('inspect', browser))[0];
  assert.equal(inspection.HostConfig.NetworkMode, 'none');
  const mounts = inspection.Mounts.map(mount => mount.Destination).sort();
  assert.deepEqual(mounts, ['/run/fc', '/run/fc-browser']);
  const elapsed = clock();
  const bound = await remote.fill(modelFixture, { company: 'Example Test Company' }, { adapter: 'hosted' });
  const timing = elapsed();
  const receipt = await remote.runs.get(bound.runId);
  assert.equal(receipt.rounds.length, 1, JSON.stringify(receipt.rounds));
  assert.equal(bound.proof.find(field => field.key === 'company')?.match, true, JSON.stringify(bound.proof));
  assert.equal(receipt.safety.verified, true);
  for (const key of ['commitClicks', 'submits', 'writesReleased']) assert.equal(receipt.safety[key], 0);
  await save('model-binding', { health, network: inspection.HostConfig.NetworkMode, mounts, timing,
    rounds: receipt.rounds, proof: bound.proof, safety: receipt.safety });
  const replayClock = clock();
  const replay = await remote.fill(modelFixture, { company: 'Updated Test Company' }, { adapter: 'hosted' });
  const replayTiming = replayClock();
  const replayRun = await remote.runs.get(replay.runId);
  assert.equal(replayRun.rounds.length, 0);
  assert.equal(replay.proof.find(field => field.key === 'company')?.onPage, 'Updated Test Company');
  const goal = await remote.do(modelFixture, 'Fill this form and stop before submit.', { company: 'Updated Test Company' },
    { adapter: 'hosted' });
  assert.equal(goal.stop?.label, 'Submit', goal.error);
  assert.equal(goal.proof.find(field => field.key === 'company')?.match, true);
  for (const safety of [replayRun.safety, goal.safety]) {
    assert.equal(safety.verified, true, JSON.stringify(safety));
    for (const key of ['commitClicks', 'submits', 'writesReleased']) assert.equal(safety[key], 0);
  }
  await save('replay-goal', { replayTiming, replay: { ...replay, safety: replayRun.safety }, goal });
  const net = JSON.parse(await call('inspect', '--format', '{{json .NetworkSettings.Networks}}', origin));
  const address = Object.values(net)[0].IPAddress;
  const fresh = await call('exec', browser, 'node', 'hosted/probe.mjs', address);
  const [boundary, ...without] = records(fresh);
  const proxyOnly = await logs(proxy);
  const withBrowser = [];
  for (const probe of probes) {
    await swapReady();
    const start = (await logs(proxy)).length;
    const url = 'https://fixture.test:8443/test-' + probe;
    const result = await remote.fill(url, { first: 'Taylor' }, { adapter: 'hosted' });
    const run = await remote.runs.get(result.runId);
    assert.equal(run.proof[0]?.match, true, JSON.stringify({ probe, run }));
    assert.equal(run.safety.verified, true);
    for (const key of ['commitClicks', 'submits', 'writesReleased']) assert.equal(run.safety[key], 0);
    withBrowser.push({ probe, safety: { verified: run.safety.verified, writesReleased: run.safety.writesReleased,
      submits: run.safety.submits, commitClicks: run.safety.commitClicks }, audit: run.safety.requests.filter(row => row.outcome === 'blocked'),
      egress: (await logs(proxy)).slice(start).filter(row => row.decision === 'deny') });
  }
  const upstream = await logs(origin);
  const rows = without.map(({ probe, session }) => ({ probe,
    proxyOnly: proxyOnly.filter(row => row.session === session), both: withBrowser.find(row => row.probe === probe) }));
  await save('hostile', { boundary, rows, upstream });
  assert.deepEqual(without.map(row => row.probe), probes);
  for (const { probe, proxyOnly: decisions } of rows) {
    const expectation = spec.get(probe);
    if (expectation) {
      const [path, reason] = expectation;
      assert.ok(decisions.some(row => row.fixturePath === path && row.reason === reason && row.decision === 'deny'),
        JSON.stringify({ probe, decisions }));
    }
  }
  assert.ok(upstream.every(row => row.transport === 'https' && row.method === 'GET' &&
    (row.path.startsWith('/test-') || row.path === '/fixture-probes.js')), JSON.stringify(upstream));
  assert.equal(upstream.filter(row => row.path.startsWith('/test-')).length, probes.length * 2);
  const comparable = async (client, url, data, adapter) => {
    const result = await client.fill(url, data, { adapter });
    const run = await client.runs.get(result.runId);
    const view = ({ fingerprint, text, json }) => ({ fingerprint, text, json });
    return {
      start: view(run.steps[0].view), end: view(run.steps.at(-1).view), proof: result.proof,
      safety: { verified: run.safety.verified, writesReleased: run.safety.writesReleased, submits: run.safety.submits },
    };
  };
  const parity = [];
  for (const { url, data } of offline) {
    const plain = await comparable(direct, url, data);
    const boxed = await comparable(remote, url, data, 'hosted');
    assert.deepEqual(boxed, plain, url);
    assert.deepEqual(boxed.safety, { verified: true, writesReleased: 0, submits: 0 });
    parity.push({ url, fingerprint: boxed.start.fingerprint, finalFingerprint: boxed.end.fingerprint,
      proved: boxed.proof.filter(field => field.match).length, supplied: boxed.proof.filter(field => field.asked !== undefined).length });
  }
  await save('parity', parity);
  console.log(probes.length + ' fixture probes and ' + parity.length + ' parity comparisons passed.');
} catch (error) {
  if (isolated) {
    const { proxy, origin } = isolated.containers;
    await save('failed-probe', { proxy: await logs(proxy), origin: await logs(origin) });
  }
  throw error;
} finally {
  await Promise.allSettled([isolated?.close(), local?.close()]).then(outcomes => {
    for (const entry of outcomes) if (entry.status === 'rejected') throw entry.reason;
  });
  await rm(directory, { recursive: true, force: true });
}
