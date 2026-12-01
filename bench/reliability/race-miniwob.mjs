import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { agentTools } from '../../cli/mcp.mjs';
import { browser, evaluator } from '../miniwob/runtime.mjs';
import { compileContract, contractInstructions, observedActions } from './contract.mjs';
import { fromCheckout, frozenManifest, readJson, readLines, verifyMiniCheckout } from './bench-input.mjs';
import { episodeResult } from './outcome.mjs';
import { raceRollouts } from './race.mjs';
import { lastJsonObject } from './answer.mjs';

const { values: { campaign, l4, checkout, chromium, out, gate } } = parseArgs({ options: {
  campaign: { type: 'string' }, l4: { type: 'string' }, checkout: { type: 'string' },
  chromium: { type: 'string' }, out: { type: 'string' }, gate: { type: 'string' },
} });
if (!campaign || !l4 || !checkout || !chromium || !out || !gate) throw Error('Pass --campaign, --l4, --checkout, --chromium, --out and --gate.');
const gateResult = await readJson(gate);
if (!gateResult.complete || gateResult.killed) throw Error('The archived contract gate must pass before racing on held-out episodes.');
const { manifest, freeze } = await frozenManifest(campaign, 'miniwob');
verifyMiniCheckout(checkout, manifest);
const { remoteClient, sol } = await fromCheckout(l4, 'bench/remote/models.mjs');
const { remoteOptions, replyText, runRemotePolicy } = await fromCheckout(l4, 'bench/remote/policy.mjs');
const executeAvailable = agentTools.some(tool => tool.name === 'hopper_execute');
const tools = executeAvailable ? 'hopper_execute' : 'L4 plan';
process.env.HOPPER_CHROMIUM = chromium;
const judge = evaluator(join(campaign, 'miniwob-venv/bin/python'), checkout);
const signal = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => signal.abort(Error('Run interrupted.')));
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, 'active-'));
const receiptPath = join(out, 'race.jsonl');
const completed = new Set((await readLines(receiptPath).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
})).map(({ task, seed }) => task + '/' + seed));

async function useBrowser(task, seed, execute) {
  const worker = browser(checkout);
  const directory = await mkdtemp(join(root, 'browser-'));
  const deadline = Date.now() + 120_000;
  try {
    await worker.opened;
    const first = await worker.request('next', { directory, task, seed, deadline });
    return await execute(worker, deadline, { instruction: first.instruction, view: replyText(first.view).replace(/^Session .+$/m, '') });
  } finally {
    await worker.close();
    await rm(directory, { recursive: true, force: true });
  }
}

async function author(task, seed) {
  const first = await useBrowser(task, seed, async (_worker, _deadline, initial) => initial);
  const contractClient = await remoteClient(sol, false);
  try {
    const session = await contractClient.session(sol, contractInstructions, AbortSignal.timeout(180_000));
    try {
      const reply = await session.ask(JSON.stringify(first), []);
      return { ...reply, contract: compileContract(reply.answer), first };
    } finally { await session.close(); }
  } finally { await contractClient.close(); }
}

async function rollout(task, seed, signal) {
  const client = await remoteClient(sol, false);
  const journal = { nextId: 1, entries: [], write(entry) { this.entries.push(entry); } };
  try {
    return await useBrowser(task, seed, async (worker, deadline, initial) => {
      const episodeSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadline - Date.now()))]);
      let answer, error;
      const invoke = async command => {
        const reply = await worker.request('call', command);
        if (command.name !== 'hopper_act') return reply;
        const refreshed = await worker.request('call', { name: 'hopper_see', arguments: { detail: 'normal' } });
        return { ...reply, currentView: replyText(refreshed) };
      };
      try {
        if (executeAvailable) {
          const session = await client.session(sol, 'Return a JSON object with code for one Hopper JavaScript program. ' +
            'Use guarded page.act, page.locator, hopper.see/find/read/options/box/canvasPixels and typed Hopper edits. ' +
            'Selectors, branches and assertions should use real read-back. Include the task answer as the return value.', episodeSignal);
          try {
            const response = await session.ask(JSON.stringify(initial), []);
            journal.write({ event: 'program', ...response });
            const proposal = lastJsonObject(response.answer);
            if (typeof proposal?.code !== 'string') throw Error('Model returned no executable program.');
            const result = await invoke({ name: 'hopper_execute', arguments: { code: proposal.code } });
            if (result.isError) throw Error(replyText(result));
            answer = JSON.stringify(lastJsonObject(replyText(result))?.result ?? null);
          } finally { await session.close(); }
        } else {
          answer = await runRemotePolicy(client, sol, remoteOptions('plan'), initial,
            { invoke, mini: true, signal: episodeSignal, maxSteps: 15, journal });
        }
      } catch (failure) { error = failure.message; }
      const state = await worker.request('readback');
      const audit = await worker.request('guard');
      const metadata = await worker.request('submit', { cutoff: Date.now(), timedOut: Date.now() >= deadline });
      const evidence = { ...state, answer, observedActions: observedActions(journal.entries) };
      return { error, evidence, state: { ...state, answer: lastJsonObject(answer) ?? answer },
        writesReleased: metadata.writesReleased ?? audit.writesReleased, metadata, journal: journal.entries };
    });
  } finally { await client.close(); }
}

try {
  for (const { task } of manifest.tasks) {
    for (const seed of manifest.seeds) {
      signal.signal.throwIfAborted();
      if (completed.has(task + '/' + seed)) continue;
      const started = performance.now(), load = loadavg();
      const row = { task, seed, freeze, tools, load };
      let claim, score = null, reason, writesReleased = null;
      try {
        row.author = await author(task, seed);
        row.race = await raceRollouts({ contract: row.author.contract, signal: signal.signal,
          rollout: (_index, running) => rollout(task, seed, running) });
        writesReleased = row.race.trials.reduce((total, trial) => total + (trial.writesReleased ?? 0), 0);
        if (row.race.status === 'done') {
          claim = { status: 'done', reason: null };
          const winner = row.race.trials.find(trial => trial.index === row.race.selected);
          score = Number(await judge.score(winner.metadata) === 1);
          reason = score ? null : 'Farama reward rejected the winning end state.';
        } else {
          reason = row.race.reason;
          claim = { status: 'unknown', reason };
        }
      } catch (error) { reason = error.message; }
      Object.assign(row, { ms: performance.now() - started, loadEnd: loadavg(), score,
        ...episodeResult({ claim, score, reason, writesReleased }) });
      await appendFile(receiptPath, JSON.stringify(row) + '\n');
      console.log(JSON.stringify({ task, seed, score, endState: row.endState, reason }));
    }
  }
} finally {
  await judge.close();
  await rm(root, { recursive: true, force: true });
}
