import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { waitForLearner } from '../integrations/tray/start-learner.mjs';

const exec = promisify(execFile);
const launcher = fileURLToPath(new URL('../integrations/tray/start-learner.mjs', import.meta.url));
class Worker extends EventEmitter {
  killed = false;
  kill() { this.killed = true; }
}
const listening = { type: 'fc-learner-listening', port: 17923 };
const warm = { type: 'fc-learner-ready', port: 17923, timings: { listenerMs: 5 } };

test('the learner reports the listener and waits separately for warm', async () => {
  const worker = new Worker();
  const receipts = [];
  const ready = waitForLearner(worker, performance.now(), { onListening: receipt => receipts.push(receipt) });
  let warmed = false;
  ready.then(() => { warmed = true; });
  worker.emit('message', listening);
  await Promise.resolve();
  assert.equal(warmed, false);
  assert.equal(receipts[0].port, 17923);
  worker.emit('message', warm);
  const receipt = await ready;
  assert.equal(receipt.port, 17923);
  assert.deepEqual(receipt.timings, { listenerMs: 5 });
  assert.ok(receipt.elapsedMs >= receipts[0].elapsedMs);
  assert.equal(worker.killed, false);
  assert.equal(worker.listenerCount('message'), 0);
});

test('the startup tripwire includes the elapsed time and last reported stage and stops the worker', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const worker = new Worker();
  const ready = waitForLearner(worker, now, { limitMs: 75 });
  worker.emit('message', listening);
  worker.emit('message', { type: 'fc-learner-phase', phase: 'judgeImport' });
  const rejected = assert.rejects(ready, {
    code: 'FC_LEARNER_STARTUP_TIMEOUT', stage: 'judgeImport', elapsedMs: 75,
  });
  now = 74;
  t.mock.timers.tick(75);
  assert.equal(worker.killed, false, 'An early timer must leave the worker running.');
  now = 75;
  t.mock.timers.tick(1);
  await rejected;
  assert.equal(worker.killed, true);
});

test('a warm signal after the deadline fails even if the timer has not run', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now() - 100, { limitMs: 75 });
  worker.emit('message', warm);
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_TIMEOUT', stage: 'worker-entry' });
  assert.equal(worker.killed, true);
});

test('the worker must send listening before warm', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now());
  worker.emit('message', warm);
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_FAILED', stage: 'worker-entry' });
  assert.equal(worker.killed, true);
});

test('an early worker exit reports the stage and elapsed time', async () => {
  const worker = new Worker();
  const ready = waitForLearner(worker, performance.now());
  worker.emit('exit', 3, null);
  await assert.rejects(ready, { code: 'FC_LEARNER_STARTUP_EXITED', message: /\d+ ms in worker-entry.*exited with 3/ });
  assert.equal(worker.killed, false);
});

test('the launcher checks the embedded fc pin and only runs the CLI after warm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fc-learner-startup-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const marker = join(root, 'warm');
  const bundle = join(root, 'build', 'fc-learner.mjs');
  const launch = () => exec(process.execPath, [launcher, '--', process.execPath, '-e',
    'if (!require("node:fs").existsSync(process.argv[1])) process.exit(7); console.log("cli")', marker], {
    cwd: root, env: { ...process.env, ANORHA_HOPPER_ROOT: root }, timeout: 7_000,
  });
  try {
    git('init');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '--allow-empty', '-m', 'Test pin');
    const sha = git('rev-parse', 'HEAD');
    await mkdir(join(root, 'build'));
    await writeFile(bundle, `// fc-learner-sha: ${'0'.repeat(40)}\nthrow new Error('unexpected worker startup');\n`);
    await assert.rejects(launch(), error => /FC_LEARNER_PIN_MISMATCH/.test(error.stderr) && !error.stdout);
    await writeFile(bundle, `// fc-learner-sha: ${sha}
import { writeFileSync } from 'node:fs';
process.once('disconnect', () => process.exit());
process.send(${JSON.stringify(listening)});
setTimeout(() => {
  writeFileSync(${JSON.stringify(marker)}, '');
  process.send({ ...${JSON.stringify(warm)}, fcSha: process.argv[2] });
}, 100);
`);
    const { stdout } = await launch();
    const [first, second, command] = stdout.trim().split(/\r?\n/);
    assert.equal(JSON.parse(first).type, listening.type);
    assert.equal(JSON.parse(second).type, warm.type);
    assert.equal(JSON.parse(second).fcSha, sha);
    assert.equal(command, 'cli');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
