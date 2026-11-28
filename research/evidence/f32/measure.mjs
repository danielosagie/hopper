import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const [mode, area, condition, number, bundle] = process.argv.slice(2);
const root = process.env.F32_WINDOWS_ROOT;
const tray = join(root, 'tray');
const trace = join(area, `${mode}-${condition}-${number}-trace.json`);
const messages = [];
const started = performance.now();
const startedAt = new Date().toISOString();
const child = fork(mode === 'baseline' ? join(tray, 'scripts/serve-fc-learner.mts') : bundle, [], {
  cwd: tray,
  execArgv: [
    '--trace-event-categories=node.fs.sync,node.fs.async',
    `--trace-event-file-pattern=${trace}`,
    ...(mode === 'baseline' ? ['--import', 'tsx'] : []),
  ],
  windowsHide: true,
});
const close = once(child, 'exit');
let lastPhase = 'process-entry';
let timedOut = false;
let timeoutCutoff;
let ready;
const elapsed = () => Math.round(performance.now() - started);
const timer = setTimeout(() => {
  timedOut = true;
  timeoutCutoff = Number(process.hrtime.bigint() / 1000n);
  if (child.connected) child.disconnect();
}, 30_000);
const kill = setTimeout(() => child.kill(), 55_000);
child.on('message', message => {
  const row = { ...message, parentElapsedMs: elapsed(), traceCutoffUs: Number(process.hrtime.bigint() / 1000n) };
  messages.push(row);
  if (message.type === 'fc-learner-phase') lastPhase = message.phase;
  if (message.type === 'fc-learner-ready') {
    ready = row;
    clearTimeout(timer);
    if (child.connected) child.disconnect();
  }
});
const [exit, signal] = await close;
clearTimeout(timer);
clearTimeout(kill);

let fileReads, bytesRead, asyncReads;
try {
  const raw = readFileSync(trace, 'utf8');
  const rows = raw.endsWith(']}') ? JSON.parse(raw).traceEvents :
    Array.from(raw.matchAll(/\{"pid":.*?\}(?=,\{"pid":|\]\}|$)/g), match => JSON.parse(match[0]));
  const cutoff = ready?.traceCutoffUs ?? timeoutCutoff ?? Infinity;
  const sync = rows.filter(row => row.name === 'fs.sync.read' && row.ph === 'E' && row.ts <= cutoff && row.args.bytesRead > 0);
  const async = rows.filter(row => row.name === 'read' && row.ph === 'e' && row.ts <= cutoff
    && row.cat === 'node,node.fs,node.fs.async' && row.args.result > 0);
  fileReads = sync.length + async.length;
  asyncReads = async.length;
  bytesRead = sync.reduce((sum, row) => sum + row.args.bytesRead, 0) +
    async.reduce((sum, row) => sum + row.args.result, 0);
} catch (error) {
  if (!signal) throw error;
} finally {
  rmSync(trace, { force: true });
}
console.log(JSON.stringify({ mode, condition, run: Number(number), startedAt, finishedAt: new Date().toISOString(),
  exit, signal, timedOut, lastPhase, fileReads, asyncReads, bytesRead, messages }));
if (!ready && !timedOut) process.exitCode = 1;
