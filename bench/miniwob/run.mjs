import { randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs, promisify } from 'node:util';
import { runAgentSession } from '../../cli/agent.mjs';
import { agentInstructions, modelSpec, runChatModel } from '../../cli/agent-model.mjs';
import { hostPressure } from '../../src/timing.mjs';

import { codexBenchmarkHome } from '../codex.mjs';
import { batchSize, benchmarkTools, episodeBatch, episodeMaxMs, maxToolCalls } from './episodes.mjs';

const here = name => fileURLToPath(new URL(name, import.meta.url));
const execute = promisify(execFile);
const read = path => readFile(path, 'utf8').then(JSON.parse);
async function atomic(path, value) {
  const temp = path + '.tmp-' + randomUUID();
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n');
  await rename(temp, path);
}
const { values } = parseArgs({ options: {
  checkout: { type: 'string' }, python: { type: 'string' }, out: { type: 'string' },
  model: { type: 'string', multiple: true }, 'luna-probe': { type: 'string' }, parallel: { type: 'string', default: '1' },
  'only-model': { type: 'string', multiple: true },
  'startup-seconds': { type: 'string', default: '1800' },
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
  const ready = Promise.race([opened, sleep(250000, undefined, { ref: false }).then(() => { throw Error('Chromium did not start.'); })]);
  return {
    opened: ready,
    available: () => !exited && child.connected,
    request(method, params) {
      const id = ++replyId;
      let timer;
      return new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          pending.delete(id);
          child.kill('SIGKILL');
          reject(Error('MiniWoB++ worker timed out during ' + method + '.'));
        }, episodeMaxMs);
        pending.set(id, { resolve, reject });
        child.send({ id, method, params }, error => {
          if (!error) return;
          pending.delete(id);
          reject(error);
        });
      }).finally(() => clearTimeout(timer));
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

const models = values.model.map(spec => ({ ...modelSpec(spec), spec }));
if (new Set(models.map(({ provider, name }) => provider + '/' + name)).size !== models.length) throw Error('Supply each model once.');
const selected = new Set(values['only-model'] ?? values.model);
if ([...selected].some(spec => !values.model.includes(spec))) throw Error('Every --only-model value must also be supplied with --model.');
const specs = models.filter(model => selected.has(model.spec));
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

const providerStartupSeconds = Number(values['startup-seconds']);
if (!Number.isInteger(providerStartupSeconds) || providerStartupSeconds < 1 || providerStartupSeconds > 3600) {
  throw Error('Set startup seconds between 1 and 3600.');
}
const providerStartupMs = providerStartupSeconds * 1000;
const configuration = {
  sampleCommit, sample, models: values.model, smoke: !!values.smoke, episodeMaxMs, maxToolCalls, batchSize,
  providerStartupMs, loadLimit: 40, loadCheckMs: 300000, localGate: { episodes: 50, rate: 0.05 },
  ...(values['luna-probe'] && { lunaProbe: await read(values['luna-probe']) }),
};
const manifest = join(output, 'campaign.json');
const batchManifest = join(output, 'batched.json');
if (await exists(manifest)) {
  const previous = await read(manifest);
  for (const key of ['sampleCommit', 'sample', 'smoke', 'episodeMaxMs', 'maxToolCalls']) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(configuration[key])) throw Error('The frozen campaign configuration changed.');
  }
  if (JSON.stringify([...previous.models].sort()) !== JSON.stringify([...configuration.models].sort())) {
    throw Error('Use the original campaign models or a new output directory.');
  }
} else await atomic(manifest, configuration);
const frozen = ({ providerStartupMs, ...rest }) => rest;
if (await exists(batchManifest) && JSON.stringify(frozen(await read(batchManifest))) !== JSON.stringify(frozen(configuration))) {
  throw Error('The batched campaign configuration changed.');
}
if (!(await exists(batchManifest))) await atomic(batchManifest, configuration);

let pressure, checkedAt;
async function hostReady(signal = controller.signal) {
  while (!signal.aborted) {
    if (!pressure || performance.now() - checkedAt >= configuration.loadCheckMs) {
      checkedAt = performance.now();
      pressure = await hostPressure();
      console.log(JSON.stringify({ event: 'host-pressure', at: new Date().toISOString(), ...pressure }));
    }
    if (!(pressure.load1 > configuration.loadLimit || pressure.swap > 0.9)) return;
    await sleep(configuration.loadCheckMs, undefined, { signal });
  }
  signal.throwIfAborted();
}

const plan = tasks.flatMap(row => (values.smoke ? sample.seeds.slice(0, 2) : sample.seeds).map(seed => ({ ...row, seed })));
const phasePath = (model, row, phase) =>
  join(output, model.provider + '-' + encodeURIComponent(model.name), row.task, String(row.seed), phase + '.json');

async function loadPlan(model, phase) {
  return Promise.all(plan.map(async row => {
    const receipt = phasePath(model, row, phase);
    const previous = await read(receipt).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    const cold = phase === 'warm' ? await read(phasePath(model, row, 'cold')) : null;
    const path = dirname(receipt);
    const directory = cold ? cold.state : join(path, 'hopper-' + randomUUID());
    return { ...row, previous, receipt, path, directory, readCache: () => cacheEntries(directory) };
  }));
}

function pending(row) {
  return !row.previous || row.previous.score === null && values['retry-infrastructure'];
}

const instructions = agentInstructions.replace('the seven Hopper browser tools', 'the Hopper browser and benchmark tools') +
  '\nThis benchmark is a batch. Call bench_next first. Read its instruction and first view, then work on that episode. ' +
  'Use the current episode only. Call bench_submit when done or blocked. Call bench_next again and repeat until it says Batch complete. ' +
  'Use tool calls for every submission. Give a final response only after the batch completes.';
const judge = evaluator();

async function runBatch(model, phase, episodes, lane) {
  await hostReady();
  if (!lane.worker?.available()) lane.worker = browser();
  const worker = lane.worker;
  await worker.opened;
  const startedAt = new Date().toISOString();
  const id = Date.now() + '-' + randomUUID();
  const path = join(output, 'batches', id + '.json');
  const manifest = { id, model: model.spec, phase, startedAt, providerStartupMs,
    episodes: episodes.map(({ task, seed }) => ({ task, seed })) };
  let providerStarted, startupWrite, startupTimer, sessionTimer, result, error;
  const batchAbort = new AbortController();
  const signal = AbortSignal.any([controller.signal, batchAbort.signal]);
  const batch = episodeBatch({
    episodes, worker, judge, signal, prepare: () => hostReady(signal),
    async record(episode, summary) {
      const { task, type, seed, directory: state, cacheBefore, previous, receipt } = episode;
      if (previous) await atomic(receipt + '.attempt-' + id, previous);
      const cacheAfter = await cacheEntries(state).catch(() => null);
      await atomic(receipt, { model: model.spec, task, type, seed, phase, sampleCommit, state, cacheBefore, cacheAfter,
        batchId: id, ...summary });
      console.log(JSON.stringify({ phase, model: model.spec, task, seed, score: summary.score, outcome: summary.outcome }));
    },
  });
  function start() {
    providerStarted = performance.now();
    startupTimer = setTimeout(() => batchAbort.abort(
      Error('The model did not request an episode within ' + providerStartupSeconds + ' seconds.')), providerStartupMs);
  }
  function ready() {
    if (startupWrite) return;
    manifest.startupMs = performance.now() - providerStarted;
    startupWrite = atomic(path, manifest);
    startupWrite.catch(() => {});
  }
  function invoke(input) {
    if (input.name === 'bench_next' && manifest.firstNextMs === undefined) {
      clearTimeout(startupTimer);
      manifest.firstNextMs = performance.now() - providerStarted;
      sessionTimer = setTimeout(() => batchAbort.abort(Error('The model batch exceeded its time limit.')), 4800000);
    }
    return batch.invoke(input);
  }
  await mkdir(dirname(path), { recursive: true });
  await atomic(path, manifest);
  try {
    if (['codex', 'claude'].includes(model.provider)) {
      result = await runAgentSession(model, 'Complete this batch of ' + episodes.length + ' episodes.', {
        tools: benchmarkTools, instructions, invoke, ready, signal,
        maxSteps: episodes.length * (maxToolCalls + 4), toolTimeout: 420, benchmarkMcpStartupSeconds: 300, step: () => {},
        start, codexHome: codexBenchmarkHome,
      });
    } else {
      start();
      ready();
      const tokens = {};
      let modelCalls = 0;
      for (const episode of episodes) {
        const view = await invoke({ name: 'bench_next' });
        if (view.isError) throw batch.failure ?? Error(view.content[0].text);
        const episodeSignal = batch.episodeSignal;
        let response;
        try {
          response = await runChatModel(model, 'Complete this MiniWoB++ episode using the initial view.\n' + view.content[0].text, {
            invoke: batch.invoke, step: () => {}, maxSteps: maxToolCalls, ready: () => {},
            signal: AbortSignal.any([signal, episodeSignal]),
          });
        } catch (failure) {
          if (!episodeSignal.aborted) throw failure;
        }
        if (response) {
          modelCalls += response.modelCalls;
          for (const [key, value] of Object.entries(response.tokens)) tokens[key] = (tokens[key] ?? 0) + value;
          await batch.invoke({ name: 'bench_submit', arguments: { answer: response.answer } });
        } else {
          await batch.invoke({ name: 'bench_submit' }); // Wait for the timeout receipt before opening another context.
        }
        if (batch.failure) throw batch.failure;
      }
      result = { tokens, modelCalls, costUsd: model.provider === 'local' ? 0 : null };
    }
    if (batch.complete < episodes.length) error = batch.failure?.message ?? 'The model exited before completing its batch.';
  } catch (failure) { error = failure.message; }
  finally {
    clearTimeout(startupTimer);
    clearTimeout(sessionTimer);
    await batch.close().catch(async failure => {
      error ??= failure.message;
      await worker.close();
    });
    await startupWrite;
    await atomic(path, { ...manifest, finishedAt: new Date().toISOString(), completed: batch.complete,
      tokens: result?.tokens, modelCalls: result?.modelCalls, costUsd: result?.costUsd,
      ...(error && { error, answer: result?.answer }) });
    console.log(JSON.stringify({ event: 'batch', id, phase, model: model.spec, startupMs: manifest.startupMs ?? null,
      completed: batch.complete, planned: episodes.length, error }));
  }
}

const stopped = new Set();
async function runPass(model, phase) {
  const lane = {};
  let failures = 0;
  try {
    while (!controller.signal.aborted) {
      const rows = await loadPlan(model, phase);
      const gate = model.provider === 'local' && phase === 'cold' && !values.smoke && configuration.localGate;
      const scored = rows.filter(row => Number.isFinite(row.previous?.score));
      if (gate && scored.length >= gate.episodes &&
          scored.slice(0, gate.episodes).reduce((sum, row) => sum + row.previous.score, 0) / gate.episodes < gate.rate) {
        stopped.add(model.spec);
        await atomic(join(output, 'local-stop.json'), { model: model.spec, scored: gate.episodes,
          successes: scored.slice(0, gate.episodes).reduce((sum, row) => sum + row.previous.score, 0), threshold: gate.rate });
        return;
      }
      const remaining = rows.filter(pending);
      if (!remaining.length) {
        if (rows.some(row => !Number.isFinite(row.previous?.score))) stopped.add(model.spec);
        return;
      }
      const size = gate && scored.length < gate.episodes ? Math.min(batchSize, gate.episodes - scored.length) : batchSize;
      const batch = remaining.slice(0, size);
      try { await runBatch(model, phase, batch, lane); }
      catch (error) {
        if (controller.signal.aborted) return;
        console.error(model.spec + ' ' + phase + ': ' + error.message);
        await lane.worker?.close();
        lane.worker = undefined;
      }
      if (Number.isFinite((await read(batch[0].receipt).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      }))?.score)) failures = 0;
      else if (++failures >= 3) {
        stopped.add(model.spec);
        console.error(model.spec + ' made no progress in three batch attempts.');
        process.exitCode = 1;
        return;
      }
    }
  } finally { await lane.worker?.close(); }
}

try {
  if (await judge.score({ done: true, raw_reward: 1 }) !== 1 ||
      await judge.score({ done: true, raw_reward: 0.9 }) !== -1) throw Error('Farama binary reward preflight failed.');
  for (const phase of values.smoke ? ['cold'] : ['cold', 'warm']) {
    if (controller.signal.aborted) break;
    const active = specs.filter(model => !stopped.has(model.spec));
    const chat = active.filter(({ provider }) => ['local', 'openai'].includes(provider));
    const subscriptions = active.filter(({ provider }) => ['codex', 'claude'].includes(provider));
    const drain = async queue => {
      while (queue.length && !controller.signal.aborted) {
        const model = queue.shift();
        try { await runPass(model, phase); }
        catch (error) {
          if (controller.signal.aborted) return;
          stopped.add(model.spec);
          console.error(model.spec + ' ' + phase + ': ' + error.message);
          process.exitCode = 1;
        }
      }
    };
    await Promise.all([drain(chat), ...Array.from({ length: maxParallel }, () => drain(subscriptions))]);
  }
} finally { await judge.close(); }
if (controller.signal.aborted || [...stopped].some(spec => specs.find(model => model.spec === spec)?.provider !== 'local')) {
  process.exitCode = 1;
}
