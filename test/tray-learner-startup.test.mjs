import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { waitForLearner } from '../integrations/tray/start-learner.mjs';

class Worker extends EventEmitter {
  killed = false;
  kill() { this.killed = true; }
}

test('the learner waits for the worker to report its bound listener', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now());
  worker.emit('message', { type: 'fc-learner-phase', phase: 'listener' });
  worker.emit('message', { type: 'fc-learner-ready', port: 17923, timings: { listenerMs: 5 } });
  const receipt = await ready;
  assert.equal(receipt.port, 17923);
  assert.deepEqual(receipt.timings, { listenerMs: 5 });
  assert.ok(receipt.elapsedMs >= 0);
  assert.equal(worker.killed, false);
  assert.equal(worker.listenerCount('message'), 0);
});

test('the startup tripwire includes the elapsed time and last reported phase and stops the worker', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now() - 100, 75);
  worker.emit('message', { type: 'fc-learner-phase', phase: 'dependencies' });
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_TIMEOUT', message: /\d+ ms in dependencies.*limit 75 ms/ });
  assert.equal(worker.killed, true);
});

test('a ready signal received after the deadline fails even if the timer has not run', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now() - 100, 75);
  worker.emit('message', { type: 'fc-learner-ready', port: 17923 });
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_TIMEOUT', message: /\d+ ms in node-and-tsx/ });
  assert.equal(worker.killed, true);
});

test('an early worker exit reports the phase and elapsed time', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now());
  worker.emit('exit', 3, null);
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_EXITED', message: /\d+ ms in node-and-tsx.*exited with 3/ });
  assert.equal(worker.killed, false);
});
