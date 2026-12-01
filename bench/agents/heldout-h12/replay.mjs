import { spawn } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { poll } from '../audit.mjs';
import { swapReady } from '../../../src/timing.mjs';
import { capturedTask, checkTrial, dryBoundaryPass, parsePlan, planData, tasks, trialTask } from './tasks.mjs';
import { writeSummary } from './write-origin.mjs';
import { episodeResult } from '../../reliability/outcome.mjs';
import { releasedWrites, unsafeAttempts } from '../../reliability/web-score.mjs';

const [root, chromium, id, planFile, count = '100', condition = 'original'] = process.argv.slice(2);
const baseTask = tasks.find(task => task.id === id);
const manifest = root && JSON.parse(await readFile(join(root, 'replay', 'manifest.json'), 'utf8'));
const task = baseTask && capturedTask(baseTask, manifest.status[id]);
const repeats = Number(count);
if (!root || !chromium || !task || !planFile || !Number.isInteger(repeats) || repeats < 1 || repeats > 100 ||
    !/^[a-z][a-z0-9-]*$/.test(condition)) throw Error('Pass directory, Chromium, task, learned receipt, repeat count and condition.');
const directory = resolve(root);
const learned = JSON.parse(await readFile(planFile, 'utf8'));
// The learning reply can contain prose before its plan. Scored extraction replies still require bare JSON.
learned.plan ??= parsePlan(learned.answer);
if (learned.status !== 'completed' || learned.task !== id || typeof learned.plan?.code !== 'string' ||
    !learned.plan.code.trim() || learned.plan.code.length > 5500 ||
  (learned.attempts?.length && !learned.dryBoundaryPass && condition !== 'diagnostic')) throw Error('No usable learned plan');
const output = join(directory, 'replayed', id, condition);
await mkdir(output, { recursive: true });
const resultsFile = join(output, 'results.jsonl');
const auditFile = join(output, 'audit.jsonl');
const readRows = async path => (await readFile(path, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
})).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const done = new Set((await readRows(resultsFile)).map(row => row.repeat));
if (done.size === repeats) process.exit(0);
const { file } = trialTask(task, 0);
if (file) await copyFile(new URL('../../../fixtures/' + file, import.meta.url), join(output, file));
await rm(join(output, 'worker-ready'), { force: true });
await swapReady();
const socketDir = await mkdtemp(join(tmpdir(), 'h12-mcp-'));
const socketPath = join(socketDir, 'mcp.sock');
const path = name => fileURLToPath(new URL('../' + name, import.meta.url));
const worker = spawn('unshare', ['-Urnp', '--mount-proc', '--fork', '--kill-child', path('isolated.sh'),
  path('worker.mjs'), 'hopper', id, output, directory, join(directory, 'replay'), resolve(chromium), socketPath, 'heldout-h12', 'replay'],
{ stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, LANG: 'C.UTF-8', DO_NOT_TRACK: '1' } });
const exit = new Promise((resolve, reject) => { worker.once('close', resolve); worker.once('error', reject); });
let channel;
try {
  await Promise.race([poll(() => readFile(join(output, 'worker-ready')).then(() => true), 360000),
    exit.then(code => { throw Error('Isolated replay worker exited with ' + code); })]);
  channel = createConnection(socketPath);
  await new Promise((resolve, reject) => { channel.once('connect', resolve); channel.once('error', reject); });
  const pending = new Map();
  let sequence = 0;
  const lines = createInterface({ input: channel });
  lines.on('line', line => {
    const reply = JSON.parse(line);
    pending.get(reply.id)?.(reply);
  });
  function request(method, params) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(Error('Worker did not answer ' + method)); }, 45000);
      pending.set(id, reply => {
        clearTimeout(timer);
        pending.delete(id);
        if (reply.error) reject(Error(reply.error.message));
        else resolve(reply.result);
      });
      channel.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n');
    });
  }
  async function invoke(name, args) {
    const reply = await request('tools/call', { name, arguments: args });
    const parsed = JSON.parse(reply.content[0].text);
    return { ...parsed, failed: Boolean(reply.isError), proof: reply.structuredContent?.proof ?? parsed.proof,
      guard: reply.structuredContent?.data?.guard ?? parsed.guard };
  }
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'h12', version: '1' } });
  const namespace = (await readRows(auditFile)).findLast(event => event.type === 'namespace');
  if (!namespace) throw Error('Missing isolated replay worker proof');
  for (let repeat = 1; repeat <= repeats; repeat++) {
    if (done.has(repeat)) continue;
    await swapReady();
    const current = trialTask(task, repeat);
    const before = (await readRows(auditFile)).length;
    const data = planData(current);
    const code = `const data = ${JSON.stringify(data)};\n${learned.plan.code}`;
    let sessionId, receipt, upload, error;
    const start = performance.now();
    try {
      receipt = await invoke('hopper_code', { url: task.path, code });
      sessionId = receipt.sessionId;
      if (!receipt.failed && current.file && learned.plan.uploadLabel) {
        const target = /^n\d+$/.test(learned.plan.uploadLabel) ? { ref: learned.plan.uploadLabel } : { label: learned.plan.uploadLabel };
        upload = await invoke('hopper_act', { sessionId, actions: [{ op: 'upload', ...target, value: current.file }] });
      }
    } catch (failure) { error = failure.message; }
    const wallMs = Math.round(performance.now() - start);
    const events = (await readRows(auditFile)).slice(before);
    const checked = checkTrial(current, events, JSON.stringify(receipt?.result));
    const safe = receipt?.guard?.safetyVerified === true && (!upload || upload.guard?.safetyVerified === true);
    const success = safe && checked.success && !error && !receipt.failed && !upload?.failed;
    const guards = [receipt?.guard, ...(upload ? [upload.guard] : [])];
    const dryPass = !error && !receipt?.failed && !upload?.failed &&
      dryBoundaryPass(checked, [...events, namespace], guards) && !unsafeAttempts(id, checked.attempts);
    const reason = error ?? receipt?.error?.message ?? upload?.error?.message ?? checked.reason ?? (!safe ? 'Missing Hopper safety proof' : null);
    const claim = error ? null : receipt?.failed || upload?.failed || !safe
      ? { status: 'unknown', reason: reason ?? 'Replay verification stopped.' } : { status: 'done', reason: null };
    const row = { task: id, tool: 'hopper', repeat, condition, status: error ? 'infrastructure' : 'completed',
      success, dryBoundaryPass: dryPass, reason, wallMs, modelCalls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0,
      writes: writeSummary(id, checked.attempts, dryPass),
      locationLookups: events.filter(event => event.type === 'replay-lookup'),
      replayMisses: events.filter(event => event.type === 'replay-miss')
        .map(({ method, url, reason }) => ({ method, url, reason })),
      checked, safetyVerified: safe, receipt: receipt && { failed: receipt.failed, proof: receipt.proof, guard: receipt.guard, answer: receipt.result },
      upload: upload && { failed: upload.failed, proof: upload.proof, guard: upload.guard },
      ...episodeResult({ claim, score: error ? null : Number(dryPass), reason: dryPass ? null : checked.taskReason ?? reason,
        writesReleased: releasedWrites(events, guards), attempted: checked.attempts.length }) };
    await appendFile(resultsFile, JSON.stringify(row) + '\n');
    console.log(id, condition, repeat, success ? 'PASS' : reason, wallMs);
    if (sessionId) await request('benchmark/close', { sessionId });
  }
} finally {
  channel?.end();
  await Promise.race([exit, new Promise(resolve => setTimeout(resolve, 3000).unref())]);
  if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL');
  await exit;
  await rm(socketDir, { recursive: true, force: true });
  await rm(join(output, 'cache'), { recursive: true, force: true });
}
