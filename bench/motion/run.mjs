import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { swapReady, load } from '../../src/timing.mjs';
import { solDefault } from '../codex.mjs';
import { calibrate } from './calibrate.mjs';
import { development } from './development.mjs';
import { tasks as heldOut } from './held-out.mjs';
import { modelRunner, plannerPrompt } from './model.mjs';
import { browserWorker, desktopContainer } from './ports.mjs';
import { processResources } from './resources.mjs';
import { scripted } from './scripted.mjs';

const { values } = parseArgs({ options: {
  out: { type: 'string' }, calibration: { type: 'string' }, image: { type: 'string', default: 'hopper-motion-b3:local' },
  parallel: { type: 'string', default: '1' }, model: { type: 'string', multiple: true }, arm: { type: 'string', multiple: true },
  task: { type: 'string', multiple: true }, seed: { type: 'string', multiple: true }, engine: { type: 'string' },
  split: { type: 'string' },
  scripted: { type: 'boolean' }, 'script-delay': { type: 'string', default: '1800' }, 'retry-infrastructure': { type: 'boolean' }, 'record-video': { type: 'string' },
  'skip-probe': { type: 'boolean' },
} });
if (!values.out) throw Error('Set --out to a run directory.');
const root = new URL('../../', import.meta.url);
const paths = ['author-prompt.txt', 'development.mjs', 'desktop.py', 'held-out.mjs', 'inventory.json'].map(name => 'bench/motion/' + name);
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const frozenCommit = git(['log', '-1', '--format=%H', '--', 'bench/motion/inventory.json']);
if (!frozenCommit || git(['diff', '--name-only', frozenCommit, '--', ...paths])) throw Error('The committed motion suite changed after the freeze.');
const inventory = JSON.parse(await readFile(new URL('inventory.json', import.meta.url), 'utf8'));
const tasks = [...development, ...heldOut.map(task => ({ ...task, engine: 'browser', split: 'held-out' }))];
if (tasks.length !== inventory.targetTasks || new Set(tasks.map(task => task.id)).size !== tasks.length ||
    development.length !== heldOut.length || development.filter(task => task.engine === 'desktop').length < 5) {
  throw Error('Frozen motion inventory is incomplete.');
}
const out = resolve(values.out);
const parallel = Number(values.parallel);
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 6) throw Error('Use one to six motion workers.');
const directory = join(out, 'rows');
await mkdir(directory, { recursive: true });
const read = path => readFile(path, 'utf8').then(JSON.parse);
const exists = path => stat(path).then(() => true, error => error.code === 'ENOENT' ? false : Promise.reject(error));
async function save(path, row) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(row) + '\n');
  await rename(temporary, path);
}
const calPath = join(out, 'calibration.json');
const calibration = values.calibration ? await read(resolve(values.calibration)) : await exists(calPath) ? await read(calPath) : await calibrate(inventory.calibrationSeed);
if (!await exists(calPath)) await save(calPath, calibration);
const scoped = (selected, allowed) => {
  if (selected?.some(value => !allowed.includes(value))) throw Error('Unknown selection: ' + selected.join(', '));
  return selected ?? allowed;
};
const taskIds = scoped(values.task, tasks.map(task => task.id));
const scriptDelay = Number(values['script-delay']);
if (!Number.isInteger(scriptDelay) || scriptDelay < 1000 || scriptDelay > 10000) throw Error('Script delay must be 1000 to 10000 ms.');
const models = values.scripted ? ['scripted-' + scriptDelay + 'ms'] : scoped(values.model ?? inventory.models, [...inventory.models, solDefault]);
const arms = scoped(values.arm, inventory.arms);
const seeds = scoped(values.seed?.map(Number), inventory.seeds);
const splits = scoped(values.split && [values.split], ['development', 'held-out']);
const jobs = tasks.filter(task => taskIds.includes(task.id) && (!values.engine || task.engine === values.engine) &&
  splits.includes(task.split) && (!values.scripted || task.split === 'development')).flatMap(task =>
  models.flatMap(model => arms.flatMap(arm => seeds.map(seed => ({ task, model, arm, seed })))));
let rng = inventory.selectionSeed;
for (let i = jobs.length - 1; i > 0; i--) {
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  const j = rng % (i + 1);
  [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
}
const meta = { frozenCommit, inventory, calibration, parallel, load: load(), started: new Date().toISOString() };
const metaPath = join(out, 'meta.json');
if (!await exists(metaPath)) await save(metaPath, meta);
else if ((await read(metaPath)).frozenCommit !== frozenCommit) throw Error('Use a new output directory for a different suite.');
const controller = new AbortController();
process.once('SIGTERM', () => controller.abort());
process.once('SIGINT', () => controller.abort());
const signal = controller.signal;
const probes = new Map(models.map(model => [model, (async () => {
  if (values.scripted || values['skip-probe']) return { ready: true };
  const path = join(out, model + '.probe.json');
  if (await exists(path)) {
    const previous = await read(path);
    if (previous.ready || !values['retry-infrastructure']) return previous;
  }
  let probe;
  const runner = await modelRunner();
  try {
    const response = await runner.ask(model, 'Reply with only {"ok":true}. Do not use tools.', 300000);
    probe = { ready: response.plan?.ok === true, model, response };
  } catch (error) {
    probe = { ready: false, model, error: error.message };
  } finally {
    await runner.close();
  }
  await save(path, probe);
  process.stdout.write(JSON.stringify({ probe }) + '\n');
  return probe;
})()]));

function reactions(marks, capture) {
  const waiting = new Map();
  const latencies = [];
  let missed = 0;
  let expired = 0;
  for (const mark of marks) {
    const { event, name, at } = mark;
    const since = waiting.get(name);
    if (event === 'visible') waiting.set(name, { at, acted: false });
    if (event === 'acted' && since && !since.acted && at >= since.at) {
      latencies.push(at - since.at);
      since.acted = true;
    }
    if (event === 'closed' && since) {
      if (!since.acted) {
        expired++;
        const recorded = capture.some(row => row.at >= since.at && row.at <= at &&
          row.text?.toLowerCase().includes(String(name).toLowerCase()));
        if (!recorded) missed++;
      }
      waiting.delete(name);
    }
  }
  return { reactionMs: latencies, missed, expired };
}

async function trial(job, worker, desktop, planner) {
  const { task, seed, arm, model } = job;
  const recordVideo = values['record-video'] && resolve(values['record-video']);
  const args = { task: task.id, seed, mode: arm, calibration, recordVideo };
  const row = { task: task.id, split: task.split, engine: task.engine, seed, arm, model };
  let port;
  let resourceEnd;
  let before;
  let started;
  try {
    await swapReady(signal);
    if (task.engine === 'browser') {
      await worker.request('open', args, 90000);
      port = { observe: () => worker.request('observe'), act: plan => worker.request('act', plan, 85000),
        request: worker.request, close: () => worker.request('close') };
      resourceEnd = processResources(worker.pid);
    } else {
      port = await desktop.open(args);
      before = await desktop.resources();
    }
    started = performance.now();
    await port.request('start');
    const captures = [];
    const keep = view => {
      captures.push(...(view.events ?? []));
      if (view.at !== undefined) captures.push({ at: view.at, text: view.text });
      return view;
    };
    let view = keep(await port.observe());
    const history = [];
    const durations = [];
    let proof = await port.request('check');
    for (let i = 0; i < 12 && !proof.success && !signal.aborted; i++) {
      const at = performance.now();
      let plan;
      let invalid;
      if (planner) {
        const answer = await planner.ask(model, plannerPrompt(task, arm, view, history));
        plan = answer.plan;
        invalid = answer.invalid;
      } else {
        plan = scripted(task, arm, view, history);
        await delay(scriptDelay, undefined, { signal });
      }
      durations.push(performance.now() - at);
      if (invalid) {
        history.push({ error: 'Return a JSON object with a supported operation.' });
        view = keep(await port.observe());
        continue;
      }
      const observedText = view.text;
      if (typeof plan.answer === 'string') {
        await port.request('answer', plan.answer.slice(0, 1000));
        view = keep(await port.observe());
      } else if (plan.done) break;
      else if (plan.observe) view = keep(await port.observe());
      else {
        const receipt = await port.act(plan);
        view = keep(receipt.view);
        history.push({ plan, ok: receipt.ok, reason: receipt.reason, completed: receipt.completed,
          seen: receipt.seen, ...(values.scripted && { observedText }) });
        if (receipt.signals) {
          row.signals ??= {};
          for (const [key, samples] of Object.entries(receipt.signals)) (row.signals[key] ??= []).push(...samples);
        }
      }
      proof = await port.request('check');
    }
    if (!proof.success) proof = await port.request('check');
    return Object.assign(row, { success: proof.success, wallMs: performance.now() - started, modelCalls: planner ? durations.length : 0,
      ...(planner ? { modelMs: durations } : { scriptedSteps: durations.length }), marks: proof.marks, ...reactions(proof.marks, captures),
      decisions: history.map(({ observedText, ...decision }) => decision) });
  } catch (error) {
    return Object.assign(row, { infrastructureError: error.message, ...(started && { wallMs: performance.now() - started }) });
  } finally {
    if (resourceEnd) row.resources = resourceEnd();
    if (before) {
      const after = await desktop.resources().catch(() => null);
      if (after) row.resources = { cpuMs: after.cpuMs - before.cpuMs, peakBytes: after.rssBytes, memoryKind: 'end-cgroup' };
    }
    if (port) {
      if (recordVideo && task.engine === 'browser' && !signal.aborted) await delay(1600);
      const video = await port.close().catch(error => { row.closeError = error.message; });
      if (video) row.video = video;
    }
  }
}

let next = 0;
async function runWorker() {
  let worker, desktop, planner;
  let browserError, desktopError;
  try {
    while (next < jobs.length && !signal.aborted) {
      const job = jobs[next++];
      const { model, task, arm, seed } = job;
      const path = join(directory, [model, task.id, arm, seed].join('.') + '.json');
      if (await exists(path)) {
        const previous = await read(path);
        if (!previous.infrastructureError || !values['retry-infrastructure']) continue;
      }
      const probe = await probes.get(model);
      let reason = probe.ready ? undefined : probe.error ?? 'Model probe did not return the expected result.';
      if (!reason && task.engine === 'browser' && !worker && !browserError) {
        worker = browserWorker();
        try { await worker.ready; } catch (error) { browserError = error.message; }
      }
      if (!reason && task.engine === 'desktop' && !desktop && !desktopError) {
        try { desktop = await desktopContainer(values.image); } catch (error) { desktopError = error.message; }
      }
      reason ??= task.engine === 'browser' ? browserError : desktopError;
      if (!reason && !values.scripted) planner ??= await modelRunner();
      const row = reason ? { task: task.id, split: task.split, engine: task.engine, seed, arm, model, infrastructureError: reason } :
        await trial(job, worker, desktop, planner);
      if (signal.aborted) break;
      await save(path, row);
      const unusableBrowser = browserError || row.closeError ||
        /Motion worker (?:timed out|exited)|Close the current browser episode/.test(row.infrastructureError ?? '');
      if (worker && task.engine === 'browser' && unusableBrowser) {
        await worker.close();
        worker = undefined;
        browserError = undefined;
      }
      process.stdout.write(JSON.stringify({ task: row.task, model, arm, seed, success: row.success, error: row.infrastructureError }) + '\n');
    }
  } finally {
    await Promise.all([worker?.close(), desktop?.close(), planner?.close()]);
  }
}
try {
  await Promise.all(Array.from({ length: parallel }, runWorker));
} finally {
  await Promise.allSettled([...probes.values()]);
}
