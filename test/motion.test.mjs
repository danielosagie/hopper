import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { motionExecutor } from '../src/motion.mjs';

test('motion mode B requires measured windows', () => {
  assert.throws(() => motionExecutor({}, { mode: 'B' }), /Measure the settle windows/);
});

test('a malformed chunk dispatches nothing and a failed guard stops later actions', async () => {
  const actions = [];
  const adapter = {
    observe: () => ({ controls: [], text: '' }),
    frame: () => {},
    point: () => ({ x: 12, y: 20 }),
    input: action => actions.push(action.op),
    async condition(rule) {
      await delay(5);
      return { pass: rule.target === 'Start', point: { x: 12, y: 20 } };
    },
  };
  const executor = motionExecutor(adapter, { mode: 'D' });
  const click = target => ({ action: { op: 'click', target } });
  const malformed = await executor.act({ steps: [click('Start'), { action: { op: 'evaluate' } }] });
  assert.equal(malformed.ok, false);
  assert.deepEqual(actions, []);

  const rejected = await executor.act({ steps: [click('Start'),
    { ...click('Later'), guard: { state: 'enabled', target: 'Missing' }, timeoutMs: 50 },
    click('Never')] });
  assert.equal(rejected.reason, 'guard');
  assert.equal(rejected.completed, 1);
  assert.deepEqual(actions, ['click']);
});
