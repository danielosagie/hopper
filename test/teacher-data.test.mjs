import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { episodeBatch } from '../bench/episodes.mjs';
import { benchmarkTools } from '../bench/miniwob/episodes.mjs';
import { openDataset, trajectoryRows } from '../bench/teacher/data.mjs';
import { fixture, fixtureKinds, gradeFixture } from '../bench/teacher/fixtures.mjs';
import { checkPlanExtension } from '../bench/teacher/plan.mjs';

const reply = value => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });

test('teacher receipts keep the initial MCP observation and rejected calls', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-teacher-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let receipt;
  const batch = episodeBatch({
    episodes: [{ path: directory, readCache: async () => 0 }],
    tools: benchmarkTools, limitMs: 120000, maxToolCalls: 2,
    signal: new AbortController().signal, capture: true, prepare: async () => {},
    worker: {
      available: () => true,
      async request(method) {
        if (method === 'next') return { instruction: 'Choose Blue.', view: reply('1. Blue') };
        if (method === 'call') return reply({ proof: [{ match: true }], view: '2. Save' });
        if (method === 'submit') return { saved: 'Blue' };
      },
    },
    async evaluate(saved) { return { score: 1, evaluation: saved }; },
    async record(episode, result) { receipt = { initial: episode.initial, exchanges: episode.exchanges, ...result }; },
  });
  t.after(() => batch.close());
  const initial = await batch.invoke({ name: 'bench_next' });
  await batch.invoke({ name: 'hopper_act', arguments: { id: false } });
  await batch.invoke({ name: 'hopper_act', arguments: { op: 'click', id: 1, sessionId: 'supplied' } });
  await batch.invoke({ name: 'hopper_act', arguments: { op: 'click', id: 2 } });
  await batch.invoke({ name: 'bench_submit' });
  const rows = trajectoryRows(receipt);
  assert.deepEqual(receipt.initial, initial);
  assert.deepEqual(receipt.exchanges.map(exchange => exchange.executed), [false, true, true]);
  assert.deepEqual(rows.map(row => row.step), [2, 3]);
  assert.deepEqual(JSON.parse(rows[0].messages[2].content), { tool: 'hopper_act', args: { op: 'click', id: 1 } });
  assert.equal(JSON.parse(rows[1].messages[1].content).view, '2. Save');
  assert.equal(receipt.score, 1);
});

test('first shard waits for 2,000 verified decisions and publication survives a restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-dataset-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const initial = reply({ instruction: 'Inspect the form.', view: '1. Form' });
  const exchange = { name: 'hopper_see', arguments: {}, executed: true, response: reply('1. Form') };
  const makeReceipt = (index, count, score) => ({
    source: 'synthetic', kind: 'picker', task: 'picker', session: 'test',
    episodeId: 'synthetic/picker/' + index, seed: index, initial,
    exchanges: Array(count).fill(exchange), score, outcome: 'submitted',
  });
  const dataset = await openDataset(directory);
  await dataset.record(makeReceipt(-1, 1, 0));
  for (let index = 0; index < 133; index++) await dataset.record(makeReceipt(index, 15, 1));
  await assert.rejects(stat(join(directory, 'SHARD1_READY')), { code: 'ENOENT' });
  await dataset.record(makeReceipt(133, 7, 1));
  assert.ok(await stat(join(directory, 'SHARD1_READY')));
  const first = await readFile(join(directory, 'shard-0001.jsonl'), 'utf8');
  assert.equal(first.trimEnd().split('\n').length, 2002);
  const failure = JSON.parse(await readFile(join(directory, 'failures', 'test.jsonl'), 'utf8'));
  assert.equal(failure.score, 0);
  const restarted = await openDataset(directory);
  await restarted.finish();
  assert.equal(restarted.summary.total.steps, 2002);
  assert.equal(restarted.summary.shards.length, 1);
  assert.equal(await readFile(join(directory, 'shard-0001.jsonl'), 'utf8'), first);
});

test('fixtures grade saved fields with exact read answers and vary the task by seed', () => {
  for (const kind of fixtureKinds) {
    const specification = fixture(kind, 42);
    assert.notDeepEqual(fixture(kind, 78293), specification);
    assert.equal(gradeFixture(specification, { saved: specification.expected }, specification.answer).score, 1);
    assert.equal(gradeFixture(specification, { saved: null }, specification.answer).score, 0);
    if (specification.answer) {
      assert.equal(gradeFixture(specification, { saved: specification.expected }, 'incorrect code').score, 0);
    }
  }
});

test('a longer seed schedule preserves all existing episode identities', () => {
  const existing = { freeze: 'frozen', deadline: 'fixed', episodes: [{ episodeId: 'previous', task: 'previous' }] };
  const extra = { episodeId: 'more', task: 'more' };
  assert.doesNotThrow(() => checkPlanExtension(existing, { ...existing, episodes: [extra, ...existing.episodes] }));
  assert.throws(() => checkPlanExtension(existing, { ...existing, deadline: 'later' }), /different training plan/);
  assert.throws(() => checkPlanExtension(existing, { ...existing, episodes: [extra] }), /removed or changed/);
  assert.throws(() => checkPlanExtension(existing, {
    ...existing, episodes: [{ ...existing.episodes[0], task: 'different' }],
  }), /removed or changed/);
});
