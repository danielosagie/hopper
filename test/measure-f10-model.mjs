import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDemo } from '../cli/demo.mjs';
import { createClient } from '../sdk/index.mjs';
import { facebookUrl, listingFields } from '../fixtures/f8/demo.mjs';
import { startLocal } from '../src/model.mjs';
import { clock, pause } from '../src/timing.mjs';

const output = process.argv[2] ?? 'research/evidence/f10/model.json';
const directory = await mkdtemp(join(tmpdir(), 'fc-f10-model-probe-'));
const start = clock();
const ownedModels = new Set();
const service = await openDemo(directory, 0, { async startModel(options) {
  const runtime = await startLocal(options);
  if (runtime.pid !== undefined) {
    ownedModels.add(runtime.pid);
    runtime.exited.then(() => ownedModels.delete(runtime.pid));
  }
  return runtime;
} });
const listening = start();
const token = (await readFile(service.tokenPath, 'utf8')).trim();
const client = createClient({ baseUrl: service.url, token });
const report = { listening, early: (await client.health()).model, requests: [] };
try {
  await assert.rejects(client.extract(facebookUrl, listingFields), { status: 503, code: 'model_loading' });
  report.duringStartupHttp = 503;
  await service.modelReady;
  report.ready = { elapsed: start(), ...await client.health() };
  assert.equal(report.ready.model.status, 'ready');
  for (let index = 0; index < 6; index++) {
    const schema = structuredClone(listingFields);
    if (index) schema.properties.price.description = 'Price in dollars. Measurement ' + index;
    const timer = clock();
    const receipt = await client.extract(facebookUrl, schema);
    assert.equal(receipt.valid, true);
    assert.equal(receipt.modelCalls, 1);
    report.requests.push({ wall: timer(), ...receipt });
  }
  const [first, ...other] = ownedModels;
  assert.ok(first);
  assert.equal(other.length, 0);
  const recovery = clock();
  process.kill(first, 'SIGKILL');
  for (let attempt = 0; attempt < 500; attempt++) {
    const { model } = await client.health();
    if (model.status === 'reloading') report.reloading ??= model;
    if (model.status === 'ready' && model.restarts === 1) {
      report.recovered = { elapsed: recovery(), model };
      break;
    }
    await pause(35);
  }
  assert.ok(report.reloading);
  assert.ok(report.recovered);
  const [second, ...extra] = ownedModels;
  assert.ok(second && second !== first);
  assert.equal(extra.length, 0);
  const timer = clock();
  const after = await client.extract(facebookUrl, listingFields);
  assert.equal(after.modelCalls, 0);
  assert.equal(after.valid, true);
  report.afterCrash = { wall: timer(), ...after };
} finally {
  await service.close();
  report.childrenAfterShutdown = [...ownedModels];
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  await rm(directory, { recursive: true, force: true });
}
assert.deepEqual(report.childrenAfterShutdown, []);
