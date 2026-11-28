import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHopperClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { clock } from '../src/timing.mjs';
import { applicationUrl, facebookUrl, jobGoal, listingFields, profile, resolveF8 } from '../fixtures/f8/demo.mjs';

export async function openDemo(root, port, { startModel } = {}) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(root, 'demo-'));
  return startServer({ directory, port, migrate: false, maxSessions: 1, verify: null, startModel,
    resolveEntry(url) {
      const fixture = resolveF8(url);
      if (!fixture) throw Error('The offline demo only opens bundled fixtures.');
      return fixture;
    },
    admitNavigation() { throw Error('The offline demo only opens bundled fixtures.'); },
  });
}

export async function runDemo(server, report) {
  const client = createHopperClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  await server.modelReady;
  const { model } = await client.health();
  if (model.status !== 'ready') throw Error(model.error ?? 'The demo needs the local model.');
  const steps = [
    ['Extract listing', () => client.extract(facebookUrl, listingFields), result => result.valid],
    ['Navigate to application', () => client.navigate(applicationUrl, jobGoal), result => result.reached],
    ['Fill two-step form', () => client.do(applicationUrl, jobGoal, profile), result => result.stop && result.status === 'passed'],
    ['Replay from cache', () => client.do(applicationUrl, jobGoal, profile), result =>
      result.stop && result.status === 'passed' && result.modelCalls === 0 &&
      result.cache.length === 2 && result.cache.every(stage => stage.whole)],
  ];
  for (const [step, execute, valid] of steps) {
    const timer = clock();
    const result = await execute();
    const timing = timer();
    if (!valid(result) || !result.safety?.verified) throw Error(step + ' failed. ' + (result.error ?? result.gate ?? 'Check the run receipt.'));
    await report({ step, timing, modelCalls: result.modelCalls, link: server.url + '/#runs/' + result.runId, result });
  }
}
