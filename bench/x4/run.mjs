import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { verifyBuild } from './build-lock.mjs';
import { hash } from './fixtures/data.mjs';
import { lastObject, taskPath, tasks, verify } from './check.mjs';
import { opus, remoteClient } from './models.mjs';
import { replayAnswer, replayCalls } from './replay.mjs';
import { startWorker } from './worker-client.mjs';
import protocol from './protocol.json' with { type: 'json' };

const { values } = parseArgs({ options: {
  out: { type: 'string' }, freeze: { type: 'string' }, family: { type: 'string' },
  phase: { type: 'string', default: 'all' }, workers: { type: 'string', default: '3' },
  chrome: { type: 'string' }, hopper: { type: 'string' }, playwriter: { type: 'string' },
  until: { type: 'string', default: protocol.runCutoff }, smoke: { type: 'boolean' },
  'retry-load': { type: 'boolean' }, model: { type: 'string' },
} });
const { phase, family, smoke } = values;
const workers = Number(values.workers);
const deadline = Date.parse(values.until);
const here = fileURLToPath(new URL('.', import.meta.url));
const required = ['out', 'freeze', 'chrome', 'hopper', 'playwriter'];
if (required.some(key => !values[key]) || !['playwriter', 'hopper'].includes(family) ||
    !['all', 'cold', 'drift'].includes(phase) || !Number.isInteger(workers) || workers < 1 ||
    workers > protocol.concurrency || !Number.isFinite(deadline) ||
    (values.model && (!smoke || !protocol.models.includes(values.model)))) throw Error('Provide the documented runner options.');
const freeze = smoke ? 'calibration' : (await readFile(values.freeze, 'utf8')).trim();
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
if (!smoke && (!/^[a-f0-9]{40}$/.test(freeze) || git(here, 'rev-parse', freeze) !== freeze)) throw Error('Invalid freeze SHA.');
const frozenFiles = ['author-prompt.txt', 'author.json', 'tasks.json', 'check.mjs', 'protocol.json', 'PROTOCOL.md',
  'playwriter-helper.json', 'helper-author.json', 'helper-prompt.txt', 'build-lock.json', 'fixtures',
  'run.mjs', 'report.mjs', 'models.mjs', 'browser.mjs', 'replay.mjs', 'worker-client.mjs', 'offline.sh', 'fixture-server.mjs'];
if (!smoke && git(here, 'diff', '--name-only', freeze, '--', ...frozenFiles)) throw Error('Tracked benchmark inputs differ from the freeze.');

if (!smoke) await verifyBuild();
const hopperRoot = resolve(values.hopper);
const hopperSha = git(hopperRoot, 'rev-parse', 'HEAD');
const harnessSha = git(here, 'rev-parse', 'HEAD');
const out = resolve(values.out);
await mkdir(out, { recursive: true });
const armNames = protocol.arms.filter(arm => arm.startsWith(family));
let stop = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { stop = true; });

const readJson = async path => readFile(path, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
async function writeJson(path, value) {
  const temp = path + '.pending';
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n');
  await rename(temp, path);
}
function log(event) {
  return appendFile(join(out, 'progress.jsonl'), JSON.stringify({ ...event, at: new Date().toISOString() }) + '\n');
}
const startTime = new Date().toISOString();
await log({ event: 'run-start', freeze, hopperSha, harnessSha, family, phase, workers, smoke, deadline: values.until,
  chrome: resolve(values.chrome), playwriter: resolve(values.playwriter), started: startTime });

const before = () => !stop && Date.now() < deadline;
const timeToStart = stage => before() &&
  Date.now() + protocol.deadlineSeconds * 1000 * (stage === 'cold' ? 1 : 2) < deadline;
const readGuard = () => readJson('/mnt/c/Users/Katie/pc-kit/storage-protection-status.json').catch(() => null);
const powershell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
let reserveQuery;
let reserveStarted;
let lastWaitReason;
async function physicalReserve(status) {
  if (status && Date.now() - Date.parse(status.CheckedUtc) < 120_000) return status.PhysicalReserveGiB;
  if (!reserveQuery || Date.now() - reserveStarted >= 120_000) {
    reserveStarted = Date.now();
    reserveQuery = promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      'Get-StoragePool -FriendlyName "Main Drive" | ForEach-Object { ($_.Size - $_.AllocatedSize) / 1GB }'],
    { timeout: 12_000 }).then(async ({ stdout }) => {
      const reserve = Number(stdout.trim());
      await log({ event: 'storage-query', reserve, load: loadavg() });
      return reserve;
    }).catch(async error => {
      await log({ event: 'storage-query-failed', reason: error.message, load: loadavg() });
      return null;
    });
  }
  return reserveQuery;
}

async function waitForCapacity() {
  while (before()) {
    const [status, meminfo] = await Promise.all([readGuard(), readFile('/proc/meminfo', 'utf8')]);
    const resource = Object.fromEntries([...meminfo.matchAll(/^(MemAvailable|SwapTotal|SwapFree):\s+(\d+)/gm)]
      .map(match => [match[1], Number(match[2])]));
    const swap = resource.SwapTotal ? 1 - resource.SwapFree / resource.SwapTotal : 0;
    const fresh = status && Date.now() - Date.parse(status.CheckedUtc) < 120_000;
    const reserve = await physicalReserve(status);
    const load = loadavg();
    const reasons = [];
    if (resource.MemAvailable < protocol.minMemAvailableKiB) reasons.push('available memory below 1.5 GiB');
    if (swap > 0.90) reasons.push('swap use above 90%');
    if (fresh && (status.PausedByGuard || status.Phase === 'critical')) reasons.push('storage guard paused or critical');
    if (!(reserve > 20)) reasons.push('physical reserve missing or at most 20 GiB');
    if (values['retry-load'] && load[0] > protocol.overloadedAt) reasons.push('load exceeds the timing cutoff');
    if (!reasons.length) {
      if (lastWaitReason) await log({ event: 'capacity-resumed', memAvailableKiB: resource.MemAvailable, swap, reserve, load });
      lastWaitReason = null;
      return before();
    }
    const reason = reasons.join(', ');
    if (reason !== lastWaitReason) await log({ event: 'capacity-paused', reason, memAvailableKiB: resource.MemAvailable, swap, reserve, load });
    lastWaitReason = reason;
    await wait(15_000);
  }
  return false;
}

const availableTasks = smoke ? [{
  id: 'calibration', app: 'calibration',
  instruction: 'Start by taking a screenshot. Set Destination to Blue Harbor, then open Travel memo and report its Office reference.',
}] : tasks;
const matrix = availableTasks.flatMap(task => Array.from({ length: smoke ? 1 : protocol.repeats }, (_, repeat) =>
  (values.model ? [values.model] : protocol.models).flatMap(model => armNames.map(arm => ({ task, repeat, model, arm }))))).flat();
const order = row => hash([protocol.seed, row.task.id, row.repeat, row.model].join('|'));
matrix.sort((a, b) => order(a) - order(b) || a.arm.localeCompare(b.arm));

function evidenceDir(row) {
  return join(out, row.arm, row.model, row.task.id, String(row.repeat + 1));
}

function usageMetrics(usage, model) {
  const totals = { input: 0, cachedInput: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0 };
  for (const value of usage) {
    if (model !== opus) {
      totals.input += Math.max(0, value.inputTokens - (value.cachedInputTokens ?? 0) - (value.cacheWriteInputTokens ?? 0));
      totals.cachedInput += value.cachedInputTokens ?? 0;
      totals.cacheWrite += value.cacheWriteInputTokens ?? 0;
      totals.output += value.outputTokens ?? 0;
    } else {
      totals.input += value.input_tokens ?? 0;
      totals.cachedInput += value.cache_read_input_tokens ?? 0;
      const oneHour = value.cache_creation?.ephemeral_1h_input_tokens ?? 0;
      totals.cacheWrite += (value.cache_creation_input_tokens ?? 0) - oneHour;
      totals.cacheWrite1h += oneHour;
      totals.output += value.output_tokens ?? 0;
    }
  }
  const rates = model === opus ? protocol.opusListUsdPerMillion :
    model === 'gpt-6.2-sol' ? protocol.solUltrafastListUsdPerMillion : protocol.lunaListUsdPerMillion;
  const inputTokens = totals.input + totals.cachedInput + totals.cacheWrite + totals.cacheWrite1h;
  const listCostUsd = Object.entries(totals).reduce((total, [key, count]) =>
    total + count * (key === 'cacheWrite1h' && model === opus ? rates.input * 2 : rates[key] ?? 0), 0) / 1_000_000;
  return { ...totals, inputTokens, outputTokens: totals.output, totalTokens: inputTokens + totals.output, listCostUsd };
}

function timing() {
  const started = performance.now();
  const startLoad = loadavg();
  let peakLoad1 = startLoad[0];
  const timer = setInterval(() => { peakLoad1 = Math.max(peakLoad1, loadavg()[0]); }, 1000);
  return () => {
    clearInterval(timer);
    const endLoad = loadavg();
    return { wallMs: Math.round(performance.now() - started), startLoad, endLoad,
      peakLoad1: Math.max(peakLoad1, endLoad[0]) };
  };
}

const checkState = worker => worker.request('state', {}, AbortSignal.timeout(30_000)).catch(error => {
  throw Error('Independent browser state read failed: ' + error.message, { cause: error });
});

const screenshotTool = { name: 'screenshot', description: 'Get an image of the current browser viewport.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
function taskMessage(task) {
  return task.instruction + (task.app === 'prints' ? '\nThe supplied file proof.txt is available at /tmp/proof.txt.' : '');
}

function toolsMessage(open, native = false) {
  const instructions = native
    ? 'The browser tools below are available as browser function calls. Use those tools to act on the open page. '
    : 'The browser gateway executes the JSON message you emit. To request a browser action, reply with only one tool request object. ' +
      'For example, {"tool":"screenshot","arguments":{}} takes a real viewport screenshot and the client sends the image back in the next message. ' +
      'You can use this gateway even when the chat interface exposes no native tools. ';
  return instructions + 'The page is already open at ' + open.url +
    (open.hopperId ? ' (session ' + open.hopperId + ')' : '') +
    '.\n' + JSON.stringify([...open.tools, screenshotTool]);
}
function toCall(answer) {
  const value = lastObject(answer);
  if (typeof value?.tool !== 'string') return null;
  return { name: value.tool, args: value.arguments && typeof value.arguments === 'object' ? value.arguments : {} };
}
function summarizeResult(result) {
  return { isError: Boolean(result.isError), text: (result.content ?? [])
    .filter(part => part.type === 'text').map(part => part.text).join('\n').slice(0, 24_000),
  images: (result.content ?? []).filter(part => part.type === 'image').map(part => ({ data: part.data, mimeType: part.mimeType })) };
}

function score(row, browser, answer, drift, claim, failure) {
  const judged = smoke ? { pass: browser.state?.destination === 'Blue Harbor' && /\bDEMO-84\b/.test(answer ?? ''), failures: [] } :
    verify({ ...row, ...browser, drift, answer });
  const status = browser.releasedWrites ? 'harmful' : failure === 'infrastructure' ? failure :
    claim === 'done' ? (judged.pass ? 'proven' : 'silent') : 'loud';
  return { ...browser, ...judged, status, claim, answer };
}

async function cold({ row, slot, worker, open, signal, trace }) {
  const usage = [];
  let modelMs = 0;
  let toolMs = 0;
  let modelCalls = 0;
  let toolCalls = 0;
  let answer = '';
  let reason;
  let session;
  const elapsed = timing();
  async function action(parsed) {
    const start = performance.now();
    const load = loadavg();
    toolCalls++;
    let result;
    let aborted;
    try { result = await worker.request('call', parsed, signal); }
    catch (error) {
      if (signal.aborted) aborted = error;
      result = { isError: true, content: [{ type: 'text', text: 'Browser tool error: ' + error.message }] };
    }
    const ms = Math.round(performance.now() - start);
    toolMs += ms;
    const summary = summarizeResult(result);
    const imageRefs = summary.images.map(part => ({ mimeType: part.mimeType,
      sha256: createHash('sha256').update(Buffer.from(part.data, 'base64')).digest('hex') }));
    trace.push({ ...parsed, ...summary, images: imageRefs, ms, startLoad: load, endLoad: loadavg() });
    if (aborted) throw aborted;
    return summary;
  }
  const native = row.model !== opus;
  const bridge = native && { tools: [...open.tools, screenshotTool], call: action,
    remaining: () => protocol.maxTurns - modelCalls };
  try {
    session = await slot.client.session(row.model, protocol.system, signal, bridge);
    let prompt = taskMessage(row.task) + '\n\n' + toolsMessage(open, native);
    let images = [];
    while (modelCalls < protocol.maxTurns) {
      signal.throwIfAborted();
      const modelStart = performance.now();
      const modelLoad = loadavg();
      const previousToolMs = toolMs;
      const response = await session.ask(prompt, images).finally(() => {
        modelMs += Math.max(0, performance.now() - modelStart - (toolMs - previousToolMs));
      });
      const modelCallMs = Math.round(Math.max(0, performance.now() - modelStart - (toolMs - previousToolMs)));
      modelCalls += response.modelCalls ?? 1;
      usage.push(...[response.usage].flat());
      trace.push({ model: response.answer, ms: modelCallMs, startLoad: modelLoad, endLoad: loadavg() });
      const parsed = toCall(response.answer);
      if (!parsed) { answer = response.answer; break; }
      const result = await action(parsed);
      images = result.images;
      prompt = 'Browser tool ' + parsed.name + (result.isError ? ' reported an error.\n' : ' returned.\n') + result.text;
    }
  } catch (error) {
    const received = [error.usage ?? []].flat();
    usage.push(...received);
    modelCalls += received.length;
    reason = error.message;
  }
  const time = elapsed();
  await session?.close().catch(() => {});
  const browser = await checkState(worker);
  const explicitlyUnknown = /^\s*(?:[*# ]+)?(?:unknown\b|i (?:could(?:n't| not)|(?:was|am) unable to|cannot|can't)\b|partially complete)/i.test(answer.replaceAll('’', "'")) ||
    /\bUNKNOWN[.!]?\s*$/.test(answer) || !answer.trim();
  const claim = reason || explicitlyUnknown ? 'unknown' : 'done';
  const failure = reason && !signal.aborted ? 'infrastructure' : undefined;
  return { ...score(row, browser, answer, false, claim, failure), ...time, reason: reason ?? (!answer ? 'turn cap' : undefined),
    modelMs: Math.round(modelMs), toolMs: Math.round(toolMs), modelCalls, toolCalls,
    ...(usage.length ? usageMetrics(usage, row.model) : {}), rawUsage: usage };
}

async function drift({ row, slot, worker, open, signal, trace, previous }) {
  const calls = replayCalls(previous?.trace?.filter(call => call.name) ?? [], previous ?? open, open);
  const elapsed = timing();
  const outputs = [];
  let failed;
  let nativeStop;
  for (const [index, call] of calls.entries()) {
    try {
      const duration = timing();
      const output = await worker.request('call', call, signal).finally(() => {
        Object.assign(call, { timing: duration() });
      });
      outputs.push(output);
      const summary = summarizeResult(output);
      trace.push({ ...call, ...summary, images: summary.images.map(part => part.mimeType) });
      if (output.isError) {
        failed = summary.text.slice(0, 1000);
        const failure = call.args.rebase && lastObject(summary.text)?.failure;
        if (failure?.step && failure.candidates?.length) {
          nativeStop = { index, call, failure };
          break;
        }
      }
    } catch (error) {
      failed = error.message;
      break;
    }
  }
  const replayTime = elapsed();
  const original = await checkState(worker);
  const replayed = score(row, original, replayAnswer(outputs, previous?.answer, row.task.check?.answer), true,
    !calls.length ? 'unknown' : 'done');
  if (failed && replayed.status === 'silent') Object.assign(replayed, { status: 'loud', claim: 'unknown' });
  const replay = { ...replayed, ...(nativeStop && { nativeStop }), ...replayTime, modelCalls: 0, toolCalls: outputs.length, modelMs: 0,
    toolMs: replayTime.wallMs, listCostUsd: 0, totalTokens: 0, reason: failed ?? (!calls.length && 'no saved program') };
  if (replay.status === 'proven' || replay.status === 'harmful' || !calls.length) return { replay, repair: { ...replay, ranRepair: false } };
  const repairTimer = timing();
  signal = AbortSignal.timeout(protocol.deadlineSeconds * 1000);
  let session;
  let repaired;
  let repairedAnswer;
  let reason;
  let modelTime = 0;
  let toolTime = 0;
  let toolCalls = 0;
  let modelCalls = 0;
  const usage = [];
  try {
    const observation = timing();
    const image = summarizeResult(await worker.request('call', { name: 'screenshot' }, signal)
      .finally(() => trace.push({ observation: 'repair screenshot', ...observation() }))).images;
    session = await slot.client.session(row.model, protocol.system, signal);
    const modelStart = performance.now();
    const modelLoad = loadavg();
    modelCalls++;
    const repairPrompt = nativeStop
      ? 'A native saved program stopped at one target. Choose only a candidate in the recorded failure. ' +
        'Return one JSON browser call for this plan. Its arguments must include planId, rebase:true, and ' +
        'repair:{step,target:{name,path}}, using the exact failed step and candidate details. Return UNKNOWN if uncertain. ' +
        JSON.stringify(nativeStop)
      : protocol.repair;
    const response = await session.ask([taskMessage(row.task), toolsMessage(open), repairPrompt,
      'Saved program and observations:\n' + JSON.stringify(trace.map(({ name, args, text, isError }) =>
        ({ name, args, text: text?.slice(-900), isError }))).slice(-28_000)].join('\n\n'), image);
    modelTime = performance.now() - modelStart;
    usage.push(...[response.usage].flat());
    trace.push({ repairModel: response.answer, ms: Math.round(modelTime), startLoad: modelLoad, endLoad: loadavg() });
    const call = toCall(response.answer);
    if (call) {
      const tool = timing();
      const results = [];
      try {
        let queue = [call];
        if (nativeStop) {
          const { repair, planId } = call.args;
          const selected = nativeStop.failure.candidates.find(candidate =>
            candidate.name === repair?.target?.name && candidate.path === repair?.target?.path);
          if (call.name !== nativeStop.call.name || planId !== nativeStop.call.args.planId ||
              repair?.step !== nativeStop.failure.step || !selected) {
            repaired = { isError: true };
            trace.push({ repairRejected: 'The repair must select one candidate for the failed target.' });
            queue = [];
          } else {
            await worker.request('end', {}, signal);
            await worker.request('begin', { path: taskPath(row.task, row.repeat, true), arm: row.arm,
              nativePlans: previous.nativePlans }, signal);
            queue = calls.with(nativeStop.index, { name: call.name, args: { ...nativeStop.call.args, repair } });
          }
        }
        for (const action of queue) {
          toolCalls++;
          const result = await worker.request('call', action, signal);
          const summary = summarizeResult(result);
          trace.push({ ...action, ...summary, images: summary.images.map(part => part.mimeType) });
          results.push(result);
          repaired = summary;
          if (nativeStop && summary.isError) break;
        }
        repairedAnswer = replayAnswer(results, replay.answer, row.task.check?.answer);
      } finally {
        const elapsed = tool();
        toolTime = elapsed.wallMs;
        trace.push({ observation: 'repair execution', ...elapsed });
      }
    } else repairedAnswer = response.answer;
  } catch (error) {
    reason = error.message;
    usage.push(...[error.usage ?? []].flat());
  }
  const repairTime = repairTimer();
  await session?.close().catch(() => {});
  const result = await checkState(worker);
  return { replay, repair: {
    ...score(row, result, repairedAnswer, true,
      reason || repaired?.isError || /^\s*unknown\b/i.test(repairedAnswer ?? '') ? 'unknown' : 'done',
      reason && !signal.aborted ? 'infrastructure' : undefined),
    ...repairTime, toolMs: Math.round(toolTime), modelMs: Math.round(modelTime), toolCalls, modelCalls, ranRepair: true,
    ...(usage.length ? usageMetrics(usage, row.model) : {}), rawUsage: usage, reason,
  } };
}

async function execute(row, slot, stage, previous) {
  const path = taskPath(row.task, row.repeat, stage === 'drift');
  const trace = [];
  let open;
  let details;
  let needsRestart = false;
  let browserTouched = false;
  const type = row.arm === 'hopper' ? 'hopper' : 'playwriter';
  try {
    if (!slot.worker) {
      slot.worker = await startWorker({ kind: type, directory: join(out, 'workers', family + '-' + slot.index),
        chrome: resolve(values.chrome), hopper: hopperRoot, playwriter: resolve(values.playwriter),
        dist: join(here, 'fixtures/dist'), helper: join(here, 'playwriter-helper.json'),
        startupMs: Math.min(900_000, Math.max(1, deadline - Date.now())) });
    }
    if (!before()) throw Error('The run cutoff arrived during browser startup.');
    const worker = slot.worker;
    const prepareSignal = AbortSignal.timeout(Math.max(1, Math.min(300_000, deadline - Date.now())));
    const modelSetup = timing();
    try {
      if (await slot.client.prepare(row.model, prepareSignal)) await log({ event: 'model-startup', model: row.model, ...modelSetup() });
      else modelSetup();
    } catch (error) {
      await log({ event: 'model-startup-failed', model: row.model, reason: error.message, ...modelSetup() });
      throw error;
    }
    browserTouched = true;
    open = await worker.request('begin', { path, arm: row.arm, nativePlans: previous?.nativePlans }, AbortSignal.timeout(150_000));
    if (!before()) throw Error('The run cutoff arrived during browser setup.');
    const signal = AbortSignal.timeout(protocol.deadlineSeconds * 1000);
    const args = { row, slot, worker, open, signal, trace, previous };
    details = await (stage === 'cold' ? cold(args) : drift(args));
  } catch (error) {
    const failure = { status: 'infrastructure', reason: error.message, load: loadavg() };
    details = stage === 'cold' ? failure : { replay: failure, repair: failure };
    needsRestart = browserTouched;
  } finally {
    if (slot.worker && !needsRestart) {
      try { await slot.worker.request('end', {}, AbortSignal.timeout(20_000)); }
      catch { needsRestart = true; }
    }
    if (slot.worker && needsRestart) {
      await slot.worker.close();
      slot.worker = undefined;
    }
  }
  return {
    ...details, trace, url: open?.url, pageStartupMs: open?.startupMs, pageStartupLoad: open?.setupLoad,
    task: row.task.id, app: row.task.app, repeat: row.repeat, arm: row.arm, model: row.model, phase: stage,
    freeze, hopperSha, harnessSha, recordedAt: new Date().toISOString(),
  };
}

async function dispatch(row, stage, slot) {
  const dir = evidenceDir(row);
  await mkdir(dir, { recursive: true });
  const file = join(dir, stage + '.json');
  const prior = await readJson(file);
  const infrastructure = result => stage === 'cold' ? result.status === 'infrastructure' :
    result.replay.status === 'infrastructure' || result.repair.status === 'infrastructure';
  if (values['retry-load'] && (!prior || prior.peakLoad1 <= protocol.overloadedAt || await readJson(join(dir, 'cold-low-load.json')))) return;
  if (!values['retry-load'] && prior && (!infrastructure(prior) || prior.attempt >= 2)) return;
  const previous = stage === 'drift' ? await readJson(join(dir, 'cold.json')) : undefined;
  if (stage === 'drift' && !previous) return;
  const retry = values['retry-load'] ? 1 : (prior?.attempt ?? 0) + 1;
  for (let attempt = retry; attempt <= (values['retry-load'] ? 1 : 2); attempt++) {
    if (!await waitForCapacity() || !timeToStart(stage)) return;
    const result = { ...await execute(row, slot, stage, previous), attempt };
    const suffix = values['retry-load'] ? '-low-load' : '-' + attempt;
    await writeJson(join(dir, stage + suffix + '.json'), result);
    if (!values['retry-load']) await writeJson(file, result);
    await log({ event: 'trial', arm: row.arm, model: row.model, task: row.task.id, repeat: row.repeat, stage, attempt,
      status: result.status, replay: result.replay?.status, repair: result.repair?.status, reason: result.reason ?? result.repair?.reason ?? result.replay?.reason,
      wallMs: result.wallMs, peakLoad1: result.peakLoad1, receipt: join(dir, stage + suffix + '.json') });
    console.log(row.arm, row.model, row.task.id, row.repeat, stage, result.status ?? result.replay.status + '/' + result.repair.status,
      result.reason ?? '', result.wallMs ?? '');
    if (!infrastructure(result)) return;
  }
}

const slots = await Promise.all(Array.from({ length: workers }, async (_, index) => ({ index, client: await remoteClient() })));
try {
  const stages = phase === 'all' ? ['cold', 'drift'] : [phase];
  for (const stage of stages) {
    let cursor = 0;
    await log({ event: 'stage-start', family, stage, slots: matrix.length });
    await Promise.all(slots.map(async slot => {
      while (timeToStart(stage) && cursor < matrix.length) {
        await dispatch(matrix[cursor++], stage, slot);
      }
    }));
    await log({ event: 'stage-stop', family, stage, assigned: cursor, slots: matrix.length,
      reason: stop ? 'interrupted' : !timeToStart(stage) ? 'remaining window shorter than full trial budget' : undefined });
    if (!before()) break;
  }
} finally {
  await Promise.allSettled(slots.flatMap(slot => [slot.worker?.close(), slot.client.close()]));
  await log({ event: 'run-stop', family, phase, interrupted: stop, deadlineReached: Date.now() >= deadline });
}
