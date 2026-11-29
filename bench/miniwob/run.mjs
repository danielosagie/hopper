import { spawn, execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs, promisify } from 'node:util';
import { runAgent } from '../../cli/agent.mjs';
import { modelSpec } from '../../cli/agent-model.mjs';
import { swapReady } from '../../src/timing.mjs';

const here = name => fileURLToPath(new URL(name, import.meta.url));
const execute = promisify(execFile);
const read = path => readFile(path, 'utf8').then(JSON.parse);
const { values } = parseArgs({ options: {
  checkout: { type: 'string' }, python: { type: 'string' }, out: { type: 'string' },
  model: { type: 'string', multiple: true }, 'luna-probe': { type: 'string' }, parallel: { type: 'string', default: '1' },
  'retry-infrastructure': { type: 'boolean' }, smoke: { type: 'boolean' },
} });
if (!values.checkout || !values.python || !values.out || !values.model?.length) {
  throw Error('Set --checkout, --python, --out and one or more --model values.');
}
const checkout = resolve(values.checkout);
const sample = await read(here('sample.json'));
const verify = await execute(process.execPath, [here('sample.mjs'), checkout]);
if (JSON.stringify(JSON.parse(verify.stdout)) !== JSON.stringify(sample)) throw Error('The frozen sample does not match its generator.');
const commit = await execute('git', ['log', '-1', '--format=%H', '--', here('sample.json')], { cwd: here('.') });
const sampleCommit = commit.stdout.trim();
if (!sampleCommit) throw Error('Commit the sample before running MiniWoB++.');
const output = resolve(values.out);
await mkdir(output, { recursive: true });
const python = resolve(values.python);
const maxParallel = Number(values.parallel);
if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 12) throw Error('Set parallelism between 1 and 12.');
const controller = new AbortController();
const stop = () => controller.abort();
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
const exists = path => stat(path).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});

function browser() {
  const child = spawn('unshare', ['-Urn', 'sh', '-c', 'ip link set lo up && exec "$@"', 'miniwob',
    process.execPath, here('worker.mjs'), checkout],
  { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  let replyId = 0;
  let close;
  const pending = new Map();
  const opened = new Promise((resolve, reject) => {
    function fail(error) {
      reject(error);
      for (const { reject } of pending.values()) reject(error);
      pending.clear();
    }
    child.on('message', message => {
      if (message.ready) return resolve(message);
      const callback = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) callback?.reject(Error(message.error));
      else callback?.resolve(message.value);
    });
    child.once('error', fail);
    child.once('exit', (code, signal) => fail(Error('MiniWoB++ worker exited ' + (code ?? signal) + '.')));
  });
  opened.catch(() => {});
  let exited = false;
  const closed = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
  return {
    opened,
    available: () => !exited && child.connected,
    request(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++replyId;
        pending.set(id, { resolve, reject });
        child.send({ id, method, params }, error => {
          if (!error) return;
          pending.delete(id);
          reject(error);
        });
      });
    },
    close() {
      if (!close) {
        if (child.connected) child.send({ method: 'close' }, () => {});
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        close = closed.finally(() => clearTimeout(timer));
      }
      return close;
    },
  };
}

const specs = values.model.map(spec => ({ ...modelSpec(spec), spec }));
if (new Set(specs.map(({ provider, name }) => provider + '/' + name)).size !== specs.length) throw Error('Supply each model once.');
if (specs.some(({ provider }) => provider === 'openai')) throw Error('MiniWoB++ only uses the subscription or local models.');
const tasks = values.smoke ? [{ task: 'click-button', type: 'smoke' }] : sample.tasks;
if (values.smoke && sample.tasks.some(row => row.task === tasks[0].task)) throw Error('Use an unscored smoke task.');

function evaluator() {
  const child = spawn(python, [here('evaluate.py'), join(checkout, 'miniwob/reward.py')],
    { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  let sequence = 0, stopped;
  const fail = error => {
    stopped = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  child.on('error', fail);
  child.stdin.on('error', fail);
  const closed = new Promise(resolve => child.on('close', code => {
    fail(Error('The Farama reward process stopped with exit ' + code + '.'));
    resolve();
  }));
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const { id, reward } = JSON.parse(line);
      const reply = pending.get(id);
      pending.delete(id);
      if ([-1, 0, 1].includes(reward)) reply?.resolve(reward);
      else reply?.reject(Error('Farama returned an invalid binary reward.'));
    } catch (error) { fail(error); }
  });
  return {
    score(metadata) {
      if (stopped) return Promise.reject(stopped);
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        child.stdin.write(JSON.stringify({ id, metadata }) + '\n');
      });
    },
    close() {
      child.stdin.end();
      return closed;
    },
  };
}

async function cacheEntries(directory) {
  const database = join(directory, 'runs.sqlite');
  if (!(await exists(database))) return 0;
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return db.prepare(`SELECT (SELECT count(*) FROM plans) + (SELECT count(*) FROM recipes) +
      (SELECT count(*) FROM navigation_edges) + (SELECT count(*) FROM extraction_mappings) AS entries`).get().entries;
  } finally { db.close(); }
}

async function trial(model, row, seed, phase, lane) {
  const path = join(output, model.provider + '-' + encodeURIComponent(model.name), row.task, String(seed));
  const receipt = join(path, phase + '.json');
  if (await exists(receipt)) {
    if (!values['retry-infrastructure'] || (await read(receipt)).score !== null) return;
    await rename(receipt, receipt + '.attempt-' + Date.now());
  }
  const cold = phase === 'warm' && await read(join(path, 'cold.json'));
  if (cold && cold.score === null) return;
  await swapReady(controller.signal);
  await mkdir(path, { recursive: true });
  // Warm uses the same state as the matching cold run. Failed cold infrastructure attempts use a new store.
  const directory = cold ? cold.state : join(path, 'hopper-' + Date.now());
  let worker, result, error, cacheBefore, cacheAfter;
  try {
    if (!lane.worker?.available()) lane.worker = browser();
    worker = lane.worker;
    await worker.opened;
    const start = await worker.request('open', { directory, task: row.task, seed });
    cacheBefore = await cacheEntries(directory);
    result = await runAgent({
      spec: model.spec, directory, url: start.url, maxSteps: 15, timeoutMs: 480000, signal: controller.signal,
      task: 'Open the task page and carry out the instructions it displays. Use the page you started on and finish with a short result.',
      callTool: input => worker.request('call', input),
      finish: async () => {
        const metadata = await worker.request('score');
        if (!metadata) return null;
        return { ...metadata, binaryReward: await judge.score(metadata) };
      },
    });
  } catch (failure) { error = failure.message; }
  finally {
    if (worker?.available()) {
      try { await worker.request('finish'); }
      catch (failure) {
        error ??= failure.message;
        await worker.close();
      }
    }
  }
  if (controller.signal.aborted) return;
  const score = result?.evaluation ? Number(result.evaluation.binaryReward === 1) : null;
  cacheAfter = await cacheEntries(directory).catch(() => null);
  const record = { model: model.spec, ...row, seed, phase, score, sampleCommit, state: directory, cacheBefore, cacheAfter,
    ...result, ...(error && { error }) };
  await writeFile(receipt + '.tmp', JSON.stringify(record) + '\n');
  await rename(receipt + '.tmp', receipt);
  console.log(JSON.stringify({ phase, model: model.spec, task: row.task, seed, score, error: error ?? result?.error ?? result?.evaluationError }));
}

const metadata = { sampleCommit, sample, models: values.model, smoke: !!values.smoke, episodeMaxMs: 120000, providerTimeoutMs: 480000, maxToolCalls: 15,
  ...(values['luna-probe'] && { lunaProbe: await read(values['luna-probe']) }) };
const metadataPath = join(output, 'campaign.json');
if (await exists(metadataPath) && JSON.stringify(await read(metadataPath)) !== JSON.stringify(metadata)) {
  throw Error('Use a different output directory for a different campaign configuration.');
}
await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + '\n');

const judge = evaluator();
try {
  if (await judge.score({ done: true, raw_reward: 1 }) !== 1 ||
      await judge.score({ done: true, raw_reward: 0.9 }) !== -1) {
    throw Error('Farama binary reward preflight failed.');
  }
  for (const phase of values.smoke ? ['cold'] : ['cold', 'warm']) {
    const local = [];
    const remote = [];
    for (const row of tasks) {
      for (const seed of values.smoke ? [sample.seeds[0]] : sample.seeds) {
        for (const model of specs) {
          (model.provider === 'local' ? local : remote).push(lane => trial(model, row, seed, phase, lane));
        }
      }
    }
    const drain = async jobs => {
      const lane = {};
      try {
        while (jobs.length && !controller.signal.aborted) await jobs.shift()(lane);
      } finally { await lane.worker?.close(); }
    };
    await Promise.all([drain(local), ...Array.from({ length: maxParallel }, () => drain(remote))]);
  }
} finally { await judge.close(); }
