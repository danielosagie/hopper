import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { runAgentSession } from '../../cli/agent.mjs';
import { agentInstructions, modelSpec } from '../../cli/agent-model.mjs';
import { codexBenchmarkHome, codexBenchmarkModel } from '../codex.mjs';
import { waitForHost } from '../desktop/host.mjs';
import { episodeBatch as makeBatch } from '../episodes.mjs';
import { benchmarkTools, episodeMaxMs, maxToolCalls } from '../miniwob/episodes.mjs';
import { browser, evaluator } from '../miniwob/runtime.mjs';
import { atomic, finalReport, openDataset } from './data.mjs';
import { fixture, gradeFixture } from './fixtures.mjs';
import { checkPlanExtension, frozenPlan } from './plan.mjs';

const { values } = parseArgs({ options: {
  shared: { type: 'string' }, checkout: { type: 'string' }, python: { type: 'string' },
  out: { type: 'string' }, report: { type: 'string' }, log: { type: 'string' },
  'state-root': { type: 'string' }, deadline: { type: 'string' }, smoke: { type: 'boolean' },
  parallel: { type: 'string', default: '4' }, 'batch-size': { type: 'string', default: '18' },
} });
const deadline = Date.parse(values.deadline);
const parallel = Number(values.parallel);
const batchSize = Number(values['batch-size']);
if (!values.shared || !values.checkout || !values.python || !values.out || !values['state-root'] ||
    !Number.isFinite(deadline) || !Number.isInteger(parallel) || parallel < 1 || parallel > 4 ||
    !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 25 || values.report && !values.log) {
  throw Error('Set --shared, --checkout, --python, --out, --state-root, an ISO --deadline, and 1 to 4 workers. A --report also needs --log.');
}
const output = resolve(values.out);
const checkout = resolve(values.checkout);
const stateRoot = resolve(values['state-root']);
const plan = await frozenPlan(resolve(values.shared), checkout, values.smoke);
const planPath = join(output, 'plan.json');
const manifest = { ...plan, deadline: new Date(deadline).toISOString() };
const planText = JSON.stringify(manifest, null, 2) + '\n';
const savedPlan = await readFile(planPath, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (savedPlan && savedPlan !== planText) checkPlanExtension(JSON.parse(savedPlan), manifest);
const dataset = await openDataset(output);
if (savedPlan !== planText) await atomic(planPath, planText);

const controller = new AbortController();
const interrupt = () => controller.abort(Error('Runner interrupted.'));
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
const stopAtDeadline = () => controller.abort(Error('Collection deadline reached.'));
const cutoff = setTimeout(stopAtDeadline, Math.max(0, deadline - Date.now()));
if (deadline <= Date.now()) stopAtDeadline();
const signal = controller.signal;
const model = modelSpec('codex:' + plan.model);
const { serviceTier } = codexBenchmarkModel(model.name);
const judge = evaluator(resolve(values.python), checkout);
const instructions = agentInstructions.replace('the seven Hopper browser tools', 'the Hopper browser and benchmark tools') +
  '\nCall bench_next to start each episode. Use only that episode and its compiled controls. ' +
  'Use small groups of related actions and inspect their read-back before continuing. Prefer text observations and visible labels or IDs. ' +
  'When the task is done, call bench_submit. If the instruction requests an answer, pass just that answer in its answer field. ' +
  'If blocked, pass a concise description. Repeat until bench_next says Batch complete, then give a short final response.';
const log = value => console.log(JSON.stringify({ at: new Date().toISOString(), ...value }));
async function prepare(episodeSignal) {
  if (Date.now() >= deadline) stopAtDeadline();
  episodeSignal.throwIfAborted();
  await waitForHost(episodeSignal);
  if (Date.now() >= deadline) stopAtDeadline();
  episodeSignal.throwIfAborted();
}
const sources = ['miniwob', 'synthetic'];
const queues = new Map(sources.map(source => [source,
  plan.episodes.filter(row => row.source === source && !dataset.seen.has(row.episodeId))]));
const inflight = new Map(sources.map(source => [source, 0]));

function claim(preferred) {
  const source = [preferred, ...sources].find(key => queues.get(key).length);
  if (!source) return { waiting: [...inflight.values()].some(Boolean) };
  inflight.set(source, inflight.get(source) + 1);
  return { source, rows: queues.get(source).splice(0, batchSize) };
}

async function runBatch(rows, source, worker) {
  const session = randomUUID();
  const working = await mkdtemp(join(stateRoot, 'episode-'));
  const episodes = rows.map((row, index) => ({
    ...row, path: working, directory: join(working, String(index)), readCache: async () => 0,
  }));
  const stats = { session, source, model: plan.model, serviceTier, startedAt: new Date().toISOString(),
    episodeIds: rows.map(row => row.episodeId), toolCalls: 0 };
  const batchAbort = new AbortController();
  const batchSignal = AbortSignal.any([signal, batchAbort.signal]);
  let timer, result, scored = 0;
  const batch = makeBatch({
    worker, episodes, tools: benchmarkTools, limitMs: episodeMaxMs, maxToolCalls, signal: batchSignal,
    prepare: () => prepare(batchSignal),
    capture: true,
    async evaluate(metadata, episodeMs, answer, episode) {
      if (source === 'synthetic') {
        const graded = gradeFixture(fixture(episode.task, episode.seed), metadata, answer);
        return { score: graded.score, evaluation: { ...graded.evaluation, episodeMs } };
      }
      const binaryReward = await judge.score(metadata);
      return { score: Number(binaryReward === 1), evaluation: { ...metadata, binaryReward, episodeMs } };
    },
    async record(episode, outcome) {
      const { source, kind, task, seed, episodeId, initial, exchanges, startedAt, deadline } = episode;
      if (outcome.score !== null) scored++;
      await dataset.record({ session, episodeId, source, kind, task, seed, initial, exchanges, startedAt, deadline, ...outcome });
      log({ event: 'episode', session, episodeId, kind, score: outcome.score, outcome: outcome.outcome, toolCalls: outcome.toolCalls });
    },
  });
  try {
    await dataset.session(stats);
    log({ event: 'session', session, source, planned: rows.length });
    timer = setTimeout(() => batchAbort.abort(Error('Sol did not request an episode within 10 minutes.')), 600000);
    result = await runAgentSession(model, 'Complete this batch of ' + rows.length + ' offline benchmark episode(s).', {
      tools: benchmarkTools, instructions, signal: batchSignal, ready: () => { stats.readyAt = new Date().toISOString(); },
      codexHome: codexBenchmarkHome, serviceTier, benchmarkMcpStartupSeconds: 300,
      maxSteps: rows.length * (maxToolCalls + 4), toolTimeout: 420, step: () => {},
      invoke(input) {
        stats.toolCalls++;
        if (input.name === 'bench_next' && !stats.firstNextAt) {
          stats.firstNextAt = new Date().toISOString();
          clearTimeout(timer);
          timer = setTimeout(() => batchAbort.abort(Error('The batch exceeded its time limit.')), 120000 + rows.length * (episodeMaxMs + 15000));
        }
        return batch.invoke(input);
      },
    });
    if (batch.complete < rows.length) stats.error = batch.failure?.message ?? 'Sol exited before completing the batch.';
  } catch (error) { stats.error = error.message; }
  finally {
    clearTimeout(timer);
    await batch.close().catch(error => { stats.error ??= error.message; });
    await rm(working, { recursive: true, force: true });
    await dataset.session({ ...stats, finishedAt: new Date().toISOString(),
      completed: batch.complete, scored, tokens: result?.tokens, answer: result?.answer });
    log({ event: 'session-end', session, source, completed: batch.complete, scored, error: stats.error });
  }
  return scored;
}

async function lane(index) {
  let worker, current, consecutive = 0;
  // Keep one worker on official tasks and the remaining workers on the multi-step fixtures.
  const preferred = index === 0 ? 'miniwob' : 'synthetic';
  try {
    while (!signal.aborted) {
      const { source, rows, waiting } = claim(preferred);
      if (!rows) {
        if (!waiting) return;
        await delay(2000, undefined, { signal });
        continue;
      }
      try {
        await prepare(signal);
        if (!worker?.available() || current !== source) {
          await worker?.close();
          worker = browser(checkout, source === 'synthetic');
          current = source;
        }
        await worker.opened;
        signal.throwIfAborted();
        const scored = await runBatch(rows, source, worker);
        consecutive = scored ? 0 : consecutive + 1;
      } catch (error) {
        if (!signal.aborted) {
          log({ event: 'worker-error', source, error: error.message });
          consecutive++;
          await worker?.close();
          worker = undefined;
        }
      } finally {
        inflight.set(source, inflight.get(source) - 1);
      }
      if (!signal.aborted) {
        const remaining = rows.filter(row => !dataset.seen.has(row.episodeId));
        if (remaining.length) queues.get(source).push(...remaining);
        if (remaining.length && values.smoke) throw Error('The single Sol smoke episode was not scored.');
        if (consecutive) await delay(Math.min(consecutive * 15000, 120000), undefined, { signal });
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally { await worker?.close(); }
}

let reason;
let failure;
try {
  log({ event: 'start', model: plan.model, serviceTier, parallel, deadline: new Date(deadline).toISOString(),
    freeze: plan.freeze, planned: plan.episodes.length });
  const outcomes = await Promise.allSettled(Array.from({ length: parallel }, (_, index) => lane(index)));
  failure = outcomes.find(row => row.status === 'rejected')?.reason;
  reason = failure?.message ?? signal.reason?.message ?? 'Training plan completed.';
} finally {
  clearTimeout(cutoff);
  await judge.close();
  const final = !signal.aborted ? !failure : Date.now() >= deadline;
  await dataset.finish(final);
  if (values.report && final) {
    await atomic(resolve(values.report), finalReport(dataset.summary, plan, { directory: output, reason, log: resolve(values.log) }));
  }
  log({ event: 'finish', reason, ...dataset.summary.total });
}
if (failure) throw failure;
