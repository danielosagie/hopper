import { fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';

const [tray] = process.argv.slice(2);
const started = performance.now();
const worker = fork(join(tray, 'scripts/serve-fc-learner.mts'), [], {
  cwd: tray, execArgv: ['--import', 'tsx'], windowsHide: true,
});
const exit = once(worker, 'exit');
let phase = 'worker-entry';
let ready;
let until;
let elapsedMs;
const deadline = setTimeout(() => {
  until = new Date().toISOString();
  elapsedMs = Math.round(performance.now() - started);
  worker.kill();
}, 50_000);
worker.on('message', message => {
  if (message.type === 'fc-learner-phase') phase = message.phase;
  if (message.type === 'fc-learner-ready') {
    ready = message;
    until = new Date().toISOString();
    elapsedMs = Math.round(performance.now() - started);
    if (worker.connected) worker.disconnect();
  }
});
const [code] = await exit;
clearTimeout(deadline);
console.log(JSON.stringify({ worker: worker.pid, phase, ready, until, elapsedMs, code }));
