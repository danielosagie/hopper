import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { benchmarkTools, episodeBatch, maxToolCalls } from '../bench/miniwob/episodes.mjs';
import { agentTools } from '../cli/mcp.mjs';

async function fixture(t, { clock, limitMs } = {}) {
  const path = await mkdtemp(join(tmpdir(), 'hopper-miniwob-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const requests = [];
  const receipts = [];
  const episodes = [11, 12].map(seed => ({ task: 'click-button', seed, path, directory: join(path, String(seed)),
    readCache: async () => 0 }));
  const batch = episodeBatch({
    episodes, signal: new AbortController().signal, clock, limitMs,
    prepare: async () => {},
    worker: {
      available: () => true,
      async request(method, params) {
        requests.push({ method, params });
        if (method === 'next') return { instruction: 'Click ' + params.seed, view: { content: [{ type: 'text', text: 'Button' }] } };
        if (method === 'submit') return { done: true, raw_reward: params.timedOut ? -1 : 1 };
        return { content: [] };
      },
    },
    judge: { score: async metadata => metadata.raw_reward },
    async record(episode, result) { receipts.push({ seed: episode.seed, ...result }); },
  });
  t.after(() => batch.close());
  return { batch, requests, receipts, call: (name, args) => batch.invoke({ name, arguments: args }) };
}

test('the private benchmark tools delimit two episodes and reset the tool budget', async t => {
  let now = 1000;
  const { batch, requests, receipts, call } = await fixture(t, { clock: () => now });
  assert.deepEqual(benchmarkTools.slice(0, 2).map(tool => tool.name), ['bench_next', 'bench_submit']);
  assert.ok(agentTools.every(tool => !tool.name.startsWith('bench_')));
  assert.equal((await call('hopper_see')).isError, true);
  assert.equal((await call('bench_next', { seed: 12 })).isError, true);
  assert.deepEqual(JSON.parse((await call('bench_next')).content[0].text), { instruction: 'Click 11', view: 'Button' });
  assert.equal((await call('bench_next')).isError, true);
  for (let index = 0; index < maxToolCalls; index++) assert.ok(!(await call('hopper_see')).isError);
  assert.equal((await call('hopper_see')).isError, true);
  now += 260;
  assert.deepEqual(JSON.parse((await call('bench_submit', { answer: 'done' })).content[0].text), { score: 1 });
  await call('bench_next');
  assert.ok(!(await call('hopper_see')).isError);
  now += 80;
  await call('bench_submit');
  assert.equal(batch.complete, 2);
  assert.match((await call('bench_next')).content[0].text, /Batch complete/);
  assert.deepEqual(requests.filter(row => row.method === 'next').map(row => row.params.seed), [11, 12]);
  assert.deepEqual(receipts.map(({ seed, taskMs, toolCalls }) => [seed, taskMs, toolCalls]), [[11, 260, 15], [12, 80, 1]]);
});

test('the episode timer records the official result without a model submission', async t => {
  const { batch, call, receipts } = await fixture(t, { limitMs: 40 });
  await call('bench_next');
  const signal = batch.episodeSignal;
  if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  await batch.close();
  assert.deepEqual(receipts.map(({ seed, outcome, taskMs, score }) => ({ seed, outcome, taskMs, score })),
    [{ seed: 11, outcome: 'timeout', taskMs: 40, score: 0 }]);
});
