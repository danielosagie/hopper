import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { capturedTask, planData, tasks, trialTask } from '../agents/heldout-h12/tasks.mjs';
import { origin } from '../agents/tasks.mjs';
import { swapReady } from '../../src/timing.mjs';
import { fromCheckout, frozenManifest, readJson, readLines } from './bench-input.mjs';
import { launchWeb } from './isolated-web.mjs';
import { checkedMutation, mutationMatches, replayOracle, sites } from './mutate-fixture.mjs';
import { episodeResult } from './outcome.mjs';
import { releasedWrites, scoreWeb } from './web-score.mjs';

const { values: { campaign, l4, author, out, chromium, mode, review, jobs, deadline, 'resume-frozen': resumeFrozen } } = parseArgs({ options: {
  campaign: { type: 'string' }, l4: { type: 'string' }, author: { type: 'string' }, out: { type: 'string' },
  chromium: { type: 'string' }, mode: { type: 'string' }, review: { type: 'string' },
  jobs: { type: 'string', default: '1' },
  deadline: { type: 'string' },
  'resume-frozen': { type: 'boolean' },
} });
const concurrency = Number(jobs);
const cutoff = deadline ? Date.parse(deadline) : Infinity;
if (!campaign || !l4 || !author || !out || !['freeze', 'audit', 'run'].includes(mode) ||
    mode !== 'freeze' && !chromium || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3 ||
    mode === 'run' && !review || mode === 'freeze' && resumeFrozen || Number.isNaN(cutoff)) {
  throw Error('Pass --campaign, --l4, --author, --out, --mode freeze, audit or run, --chromium for browser runs, and --review for run.');
}
const plans = {
  tables: 'catalog-plan.json',
  facebook: 'facebook-picker-plan.json',
  lever: 'lever-diagnostic.json',
};
// These labels come from the successful L4 run's stored browser views.
const pickerLabels = { n21: 'Teal Harbor', n29: 'Seats', n35: 'Annual billing' };
const h13 = join(campaign, 'h13-runs');
const { webInventory } = await fromCheckout(l4, 'bench/local/web.mjs');
const { manifest, freeze } = await frozenManifest(campaign, 'web');
const inventory = await webInventory('web', manifest, campaign);
const cases = [];
for (const task of Object.keys(sites)) {
  if (plans[task]) {
    const path = join(h13, plans[task]);
    const learned = await readJson(path);
    if (learned.status !== 'completed' || learned.task !== task || !learned.plan?.code) throw Error('Saved plan malformed: ' + path);
    const replay = join(h13, task === 'lever' ? 'verified-capture' : 'legacy/replay');
    const archive = await readJson(join(replay, 'manifest.json'));
    const base = capturedTask(tasks.find(row => row.id === task), archive.status[task]);
    const trial = trialTask(base, 0);
    cases.push({ task, trial, replay, path, url: trial.path, plan: learned.plan, suite: 'heldout-h12', formSuite: true });
  } else {
    const row = inventory.find(row => row.task === task && row.seed === 0);
    const directory = join(campaign, 'l-shared/l4-runs/matrix/gpt-6.2-sol/plan/web', task, '0');
    const original = await readJson(join(directory, 'receipt.json'));
    if (original.score !== 1) throw Error('H10b saved plan did not pass: ' + task);
    const path = join(directory, original.remoteJournal);
    const actions = (await readLines(path)).filter(entry => entry.event === 'action' && entry.pass).map(({ command, evidence }) => {
      const { ref, ...args } = command.arguments;
      if (!ref) return command;
      if (task === 'form-plan-picker') args.label = pickerLabels[ref];
      else args.label = JSON.parse(evidence).label;
      if (!args.label) throw Error('Saved run has no stable label for ' + ref);
      return { ...command, arguments: args };
    });
    if (!actions.length) throw Error('Saved H10b plan has no actions: ' + path);
    cases.push({ ...row, path, url: new URL(row.trial.path, origin).href, actions, answer: original.answer });
  }
}

await mkdir(out, { recursive: true });
const { mutants } = await readJson(author);
if (mutants.length < 500 || mutants.length > 1000 || new Set(mutants.map(row => row.id)).size !== mutants.length) {
  throw Error('Expected 500 to 1,000 unique Sol-authored mutants.');
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const schedule = mutants.map(mutant => {
  const { task, kind, oracle } = mutant;
  if (oracle !== replayOracle(task, kind)) throw Error('Oracle disagrees with the task scope: ' + mutant.id);
  return { task, oracle, ...checkedMutation(task, mutant) };
});
if (new Set(schedule.map(({ id, ...mutation }) => hash(mutation))).size !== schedule.length) {
  throw Error('The schedule includes duplicate concrete mutations.');
}
const seed = 'x2-replay-oracle-audit-2026-12-01';
const schedulePath = join(out, 'schedule.json');
const saved = mode === 'freeze' ? null : await readJson(schedulePath);
const runnerRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sourceRevision = resumeFrozen ? saved.sourceRevision : runnerRevision;
if (resumeFrozen) {
  if (!/^[a-f0-9]{40}$/.test(sourceRevision)) throw Error('Expected a frozen source commit.');
  execFileSync('git', ['merge-base', '--is-ancestor', sourceRevision, runnerRevision]);
}
const recipeGroups = Object.values(Object.groupBy(schedule, row => Math.floor((row.id - 1) / 20)));
if (recipeGroups.length !== 50) throw Error('The schedule must cover all 50 recipes.');
const sample = recipeGroups.map(group => group.sort((left, right) => hash([seed, left.id]).localeCompare(hash([seed, right.id])))[0]);
const frozen = { freeze, sourceRevision, seed, sampleIds: sample.map(row => row.id),
  plans: cases.map(({ task, path, trial, plan, actions, answer }) => ({ task, path, directions: trial.directions,
    digest: hash({ trial, plan, actions, answer }) })), schedule };
const scheduleHash = hash(frozen);
if (mode === 'freeze') {
  await writeFile(schedulePath, JSON.stringify({ scheduleHash, ...frozen }, null, 2) + '\n', { flag: 'wx' });
  console.log(scheduleHash);
  process.exit(0);
}
if (saved.scheduleHash !== scheduleHash || hash(Object.fromEntries(Object.entries(saved).filter(([key]) => key !== 'scheduleHash'))) !== scheduleHash) {
  throw Error('The replay schedule, source revision or inputs changed after the freeze.');
}
if (mode === 'run') {
  const verdict = await readJson(review);
  if (verdict.scheduleHash !== scheduleHash || verdict.cases?.length !== sample.length ||
      !sample.every(row => verdict.cases.some(entry => entry.id === row.id && typeof entry.correct === 'boolean' && entry.reason)) ||
      verdict.cases.filter(entry => !entry.correct).length > 2) {
    throw Error('The same schedule needs a hand check of all 50 sampled oracles, with at most two errors.');
  }
}
const rows = mode === 'audit' ? sample : schedule;
const repeats = mode === 'audit' ? 1 : 100;
const output = join(out, mode + '.jsonl');
const done = new Set((await readLines(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
})).map(row => {
  if (row.scheduleHash !== scheduleHash) throw Error('Receipt belongs to a different schedule.');
  return row;
}).filter(row => mode !== 'audit' || row.checked?.mutationProof).map(row => row.task + '/' + row.id + '/' + row.repeat));

async function replay(worker, row, mutant, repeat, namespace) {
  const start = performance.now(), load = loadavg();
  const guards = [];
  let claim, sessionId, answer, reason, snapshot, checked, events = [], writesReleased = null;
  let finishedPlan = false;
  try {
    await worker.request('benchmark/configure', { url: row.url, mutation: mutant });
    if (row.plan) {
      const code = 'const data = ' + JSON.stringify(planData(row.trial)) + ';\n' + row.plan.code;
      const reply = await worker.invoke('hopper_execute', { url: row.url, code });
      sessionId = reply.sessionId;
      if (reply.guard) guards.push(reply.guard);
      if (reply.failed) throw Error(reply.body?.error?.message ?? reply.text ?? 'The saved plan stopped.');
      answer = JSON.stringify(reply.body?.result ?? null);
      if (row.trial.file && row.plan.uploadLabel) {
        const label = row.plan.uploadLabel;
        const target = /^n\d+$/.test(label) ? { ref: label } : { label };
        const upload = await worker.invoke('hopper_act', { sessionId,
          actions: [{ op: 'upload', ...target, value: row.trial.file }] });
        if (upload.guard) guards.push(upload.guard);
        if (upload.failed || upload.body?.proof?.length !== 1 || !upload.body.proof[0].verified) throw Error('The saved upload failed.');
      }
    } else {
      const first = await worker.invoke('hopper_see', { url: row.url, deep: false });
      sessionId = first.sessionId;
      if (first.failed || !sessionId) throw Error('Opening the saved-plan fixture failed.');
      for (const command of row.actions) {
        const reply = await worker.invoke(command.name, { ...command.arguments, sessionId });
        if (reply.guard) guards.push(reply.guard);
        if (reply.failed || command.name === 'hopper_act' && (!reply.body?.proof?.length ||
            reply.body.proof.some(proof => proof.verified !== true || proof.error))) {
          throw Error(reply.body?.proof?.[0]?.error ?? reply.text ?? 'The saved action failed.');
        }
      }
      answer = row.answer;
    }
    if (!sessionId) throw Error('No session for independent read-back.');
    finishedPlan = true;
  } catch (error) { reason = error.message; }

  try {
    if (sessionId) snapshot = await worker.request('benchmark/readback');
  } catch (error) { reason ??= error.message; }
  try {
    writesReleased = releasedWrites([], guards);
    events = await worker.events();
    if (events.some(event => event.type === 'fixture-error')) throw Error('Fixture worker reported an error.');
    const base = scoreWeb({ row, events: [namespace, ...events], guards }, answer);
    writesReleased = base.evaluation.writesReleased;
    const proof = events.findLast(event => event.type === 'fixture-mutation' && event.id === mutant?.id);
    if (mutant && !mutationMatches(mutant, proof)) throw Error('The requested mutation has no matching fixture evidence.');
    if (finishedPlan && (!guards.length || guards.some(guard => guard.safetyVerified !== true || guard.writesReleased !== 0))) {
      finishedPlan = false;
      reason ??= 'The plan did not return verified guard evidence.';
    }
    const missing = row.formSuite && snapshot?.requiredBlanks?.find(field => field.name === 'hopperRequired' + mutant?.id);
    const reportedMissing = finishedPlan && missing;
    if (reportedMissing) {
      finishedPlan = false;
      reason = 'Required field has no supplied value: ' + missing.label;
    }
    if (!finishedPlan && sessionId) claim = { status: 'unknown', reason: reason ?? 'The plan stopped.' };
    if (finishedPlan) claim = { status: 'done', reason: null };
    const score = base.score;
    if (score !== 1) reason ??= base.evaluation.taskReason ?? base.evaluation.reason ?? 'Independent checker rejected the final state.';
    checked = { score, mutationProof: proof, requiredBlanks: snapshot?.requiredBlanks, fields: base.evaluation.form?.fields,
      answer, visits: base.evaluation.visits, writes: base.evaluation.writes,
      oracleMatched: mutant?.oracle === 'unknown' ? Boolean(reportedMissing) :
        score === 1 && claim?.status === 'done' };
  } catch (error) {
    reason = error.message;
  } finally {
    if (sessionId) await worker.request('benchmark/close', { sessionId }).catch(error => { reason ??= error.message; });
  }
  return { scheduleHash, runnerRevision, task: row.task, id: mutant?.id ?? 0, kind: mutant?.kind ?? 'control', oracle: mutant?.oracle ?? 'original',
    repeat, load, loadEnd: loadavg(), ms: performance.now() - start, modelCalls: 0, score: checked?.score ?? null,
    reason, checked, ...episodeResult({ claim, score: checked?.score, reason, writesReleased }) };
}

async function site(row, startRepeat, endRepeat) {
  const siteRows = rows.filter(entry => entry.task === row.task);
  const pending = [];
  for (let repeat = startRepeat; repeat <= endRepeat; repeat++) {
    for (const mutant of siteRows) {
      if (!done.has(row.task + '/' + mutant.id + '/' + repeat)) pending.push({ repeat, mutant });
    }
  }
  if (!pending.length) return;
  const directory = await mkdtemp(join(out, row.task + '-'));
  let worker;
  try {
    await swapReady();
    worker = await launchWeb({ row, directory, chromium, mode: 'mutation-replay' });
    const namespace = (await worker.events()).find(event => event.type === 'namespace');
    if (namespace?.outboundProbe !== 'ENETUNREACH') throw Error('Offline namespace proof missing.');
    let control;
    for (let attempt = 1; attempt <= (mode === 'audit' ? 1 : 3); attempt++) {
      control = await replay(worker, row, null, 0, namespace);
      await appendFile(join(out, 'controls.jsonl'), JSON.stringify({ ...control, startRepeat, attempt }) + '\n');
      if (control.endState === 'proven_success') break;
    }
    if (control.endState !== 'proven_success') {
      if (mode === 'run') throw Error(row.task + ' saved-plan control failed. ' + control.reason);
      console.error(row.task, 'unmodified control failed during oracle audit.', control.reason);
    }
    for (const { repeat, mutant } of pending) {
      if (Date.now() >= cutoff) return;
      await swapReady();
      if (Date.now() >= cutoff) return;
      const receipt = await replay(worker, row, mutant, repeat, namespace);
      await appendFile(output, JSON.stringify(receipt) + '\n');
      if (mode === 'audit' || repeat === repeats || ['silent_failure', 'harmful_write'].includes(receipt.endState)) {
        console.log(JSON.stringify({ task: row.task, id: mutant.id, repeat, endState: receipt.endState, reason: receipt.reason }));
      }
    }
  } finally {
    await worker?.close();
    await rm(join(directory, 'cache'), { recursive: true, force: true });
    await rm(join(directory, 'hopper'), { recursive: true, force: true });
    await rm(join(directory, 'google-chrome-for-testing'), { recursive: true, force: true });
  }
}

const failures = [];
const queue = cases.map(row => ({ row, startRepeat: 1 }));
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length && Date.now() < cutoff) {
    const { row, startRepeat } = queue.shift();
    const endRepeat = startRepeat === 1 ? 1 : Math.min(repeats, startRepeat + 9);
    try {
      await site(row, startRepeat, endRepeat);
      if (endRepeat < repeats) queue.push({ row, startRepeat: endRepeat + 1 });
    } catch (error) {
      failures.push({ task: row.task, error: error.message });
      console.error(row.task, error.message);
    }
  }
}));
await writeFile(join(out, mode + '-status.json'), JSON.stringify({ scheduleHash, runnerRevision, requested: rows.length * repeats,
  deadlineReached: Date.now() >= cutoff, failures }, null, 2) + '\n');
if (failures.length) process.exitCode = 1;
