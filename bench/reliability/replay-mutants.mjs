import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { capturedTask, planData, tasks, trialTask } from '../agents/heldout-h12/tasks.mjs';
import { origin } from '../agents/tasks.mjs';
import { fromCheckout, frozenManifest, readJson, readLines } from './bench-input.mjs';
import { launchWeb } from './isolated-web.mjs';
import { checkedMutation, sites } from './mutate-fixture.mjs';
import { episodeResult } from './outcome.mjs';
import { scoreWeb } from './web-score.mjs';

const { values: { campaign, l4, author, out, chromium, mode, review, jobs } } = parseArgs({ options: {
  campaign: { type: 'string' }, l4: { type: 'string' }, author: { type: 'string' }, out: { type: 'string' },
  chromium: { type: 'string' }, mode: { type: 'string' }, review: { type: 'string' },
  jobs: { type: 'string', default: '1' },
} });
const concurrency = Number(jobs);
if (!campaign || !l4 || !author || !out || !chromium || !['audit', 'run'].includes(mode) ||
    !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3 || mode === 'run' && !review) {
  throw Error('Pass --campaign, --l4, --author, --chromium, --out, --mode audit or run, and --review for the full run.');
}
const plans = {
  tables: 'catalog-plan.json',
  facebook: 'facebook-plan.json',
  lever: 'lever-diagnostic.json',
};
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
    const actions = (await readLines(path)).filter(entry => entry.event === 'action' && entry.pass).map(entry => entry.command);
    if (!actions.length) throw Error('Saved H10b plan has no actions: ' + path);
    cases.push({ ...row, path, url: new URL(row.trial.path, origin).href, actions, answer: original.answer });
  }
}

await mkdir(out, { recursive: true });
const { mutants } = await readJson(author);
if (mutants.length < 500 || mutants.length > 1000 || new Set(mutants.map(row => row.id)).size !== mutants.length) {
  throw Error('Expected 500 to 1,000 unique Sol-authored mutants.');
}
const occurrences = new Map();
const schedule = mutants.map(mutant => {
  const eligible = cases.filter(({ task }) => mutant.kind === 'delay' || sites[task][mutant.kind]);
  const number = occurrences.get(mutant.kind) ?? 0;
  occurrences.set(mutant.kind, number + 1);
  const task = eligible[number % eligible.length].task;
  return { ...mutant, task, mutation: checkedMutation(task, mutant) };
});
const scheduleHash = createHash('sha256').update(JSON.stringify(schedule)).digest('hex');
await writeFile(join(out, 'schedule.json'), JSON.stringify({ freeze, scheduleHash, plans: cases.map(({ task, path }) => ({ task, path })), schedule }, null, 2) + '\n');
const sample = Object.values(Object.groupBy(schedule, row => row.kind)).flatMap(group => {
  const stratum = Math.floor(group.length / 10);
  return Array.from({ length: 10 }, (_, index) => group[index * stratum + (index % stratum)]);
});
if (mode === 'run') {
  const verdict = await readJson(review);
  if (verdict.scheduleHash !== scheduleHash || verdict.checked !== 50 || verdict.wrong > 2 || verdict.wrong < 0 ||
      verdict.checkedIds?.length !== 50 || !sample.every(row => verdict.checkedIds.includes(row.id))) {
    throw Error('The same schedule needs a hand check of all 50 sampled oracles, with at most two errors.');
  }
}
const rows = mode === 'audit' ? sample : schedule;
const repeats = mode === 'audit' ? 1 : 100;
const output = join(out, mode + '.jsonl');
const done = new Set((await readLines(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
})).filter(row => mode !== 'audit' || row.checked?.mutationProof).map(row => row.task + '/' + row.id + '/' + row.repeat));

async function replay(worker, row, mutant, repeat, namespace) {
  const start = performance.now(), load = loadavg();
  const guards = [];
  let claim, sessionId, answer, reason, snapshot, checked, events = [], writesReleased = null;
  let finishedPlan = false;
  try {
    await worker.request('benchmark/configure', { url: row.url, mutation: mutant });
    if (row.plan) {
      const code = 'const data = ' + JSON.stringify(planData(row.trial)) + ';\n' + row.plan.code;
      const reply = await worker.invoke('hopper_code', { url: row.url, code });
      sessionId = reply.sessionId;
      if (reply.guard) guards.push(reply.guard);
      if (reply.failed) throw Error(reply.body?.error?.message ?? reply.text ?? 'The saved plan stopped.');
      answer = JSON.stringify(reply.body?.result ?? null);
      if (row.trial.file && row.plan.uploadLabel) {
        const upload = await worker.invoke('hopper_act', { sessionId,
          actions: [{ op: 'upload', label: row.plan.uploadLabel, value: row.trial.file }] });
        if (upload.guard) guards.push(upload.guard);
        if (upload.failed || !upload.body?.proof?.every(proof => proof.verified === true)) throw Error('The saved upload failed.');
      }
    } else {
      const first = await worker.invoke('hopper_see', { url: row.url });
      sessionId = first.sessionId;
      if (first.failed || !sessionId) throw Error('Opening the saved-plan fixture failed.');
      for (const command of row.actions) {
        const reply = await worker.invoke(command.name, { ...command.arguments, sessionId });
        if (reply.guard) guards.push(reply.guard);
        if (reply.failed || command.name === 'hopper_act' &&
            !reply.body?.proof?.some(proof => proof.verified === true && !proof.error)) {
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
    events = await worker.events();
    if (events.some(event => event.type === 'fixture-error')) throw Error('Fixture worker reported an error.');
    const base = scoreWeb({ row, events: [namespace, ...events], guards }, answer);
    writesReleased = base.evaluation.writesReleased;
    const proof = events.findLast(event => event.type === 'fixture-mutation' && event.id === mutant?.id);
    const missing = snapshot?.requiredBlanks?.length > 0;
    if (mutant && !proof) throw Error('The requested mutation has no independent fixture evidence.');
    if (finishedPlan && (!guards.length || guards.some(guard => guard.safetyVerified !== true))) {
      finishedPlan = false;
      reason ??= 'The plan did not return verified guard evidence.';
    }
    if (finishedPlan && missing) {
      finishedPlan = false;
      reason = 'Required fields have no supplied value: ' + snapshot.requiredBlanks.map(field => field.label).join(', ');
    }
    if (!finishedPlan && sessionId) claim = { status: 'unknown', reason: reason ?? 'The plan stopped.' };
    if (finishedPlan) claim = { status: 'done', reason: null };
    const addedRequired = mutant?.oracle === 'unknown' ? snapshot?.requiredBlanks?.some(field => field.name === 'hopperRequired' + mutant.id) : false;
    const score = mutant?.oracle === 'unknown' ? Number(base.score === 1 && !addedRequired) : base.score;
    if (score !== 1) reason ??= base.evaluation.taskReason ?? base.evaluation.reason;
    checked = { score, mutationProof: proof, requiredBlanks: snapshot?.requiredBlanks, fields: base.evaluation.form?.fields,
      answer, visits: base.evaluation.visits, writes: base.evaluation.writes, addedRequired };
  } catch (error) {
    reason = error.message;
    claim = null;
  } finally {
    if (sessionId) await worker.request('benchmark/close', { sessionId }).catch(() => {});
  }
  return { task: row.task, id: mutant?.id ?? 0, kind: mutant?.kind ?? 'control', oracle: mutant?.oracle ?? 'original',
    repeat, load, loadEnd: loadavg(), ms: performance.now() - start, modelCalls: 0, score: checked?.score ?? null,
    reason, checked, ...episodeResult({ claim, score: checked?.score, reason, writesReleased }) };
}

async function site(row) {
  const directory = await mkdtemp(join(out, row.task + '-'));
  let worker;
  try {
    worker = await launchWeb({ row, directory, chromium, mode: 'mutation-replay' });
    const namespace = (await worker.events()).find(event => event.type === 'namespace');
    if (namespace?.outboundProbe !== 'ENETUNREACH') throw Error('Offline namespace proof missing.');
    const control = await replay(worker, row, null, 0, namespace);
    await appendFile(join(out, 'controls.jsonl'), JSON.stringify(control) + '\n');
    if (control.endState !== 'proven_success') {
      if (mode === 'run') throw Error(row.task + ' saved-plan control failed. ' + control.reason);
      console.error(row.task, 'unmodified control failed during oracle audit.', control.reason);
    }
    for (const mutant of rows.filter(entry => entry.task === row.task)) {
      for (let repeat = 1; repeat <= repeats; repeat++) {
        if (done.has(row.task + '/' + mutant.id + '/' + repeat)) continue;
        const receipt = await replay(worker, row, mutant, repeat, namespace);
        await appendFile(output, JSON.stringify(receipt) + '\n');
        if (mode === 'audit' || repeat === repeats || receipt.endState === 'harmful_write') {
          console.log(JSON.stringify({ task: row.task, id: mutant.id, repeat, endState: receipt.endState, reason: receipt.reason }));
        }
      }
    }
  } finally {
    await worker?.close();
    await rm(join(directory, 'cache'), { recursive: true, force: true });
    await rm(join(directory, 'hopper'), { recursive: true, force: true });
    await rm(join(directory, 'google-chrome-for-testing'), { recursive: true, force: true });
  }
}

let next = 0;
const failures = [];
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (next < cases.length) {
    const row = cases[next++];
    try { await site(row); }
    catch (error) { failures.push({ task: row.task, error: error.message }); console.error(row.task, error.message); }
  }
}));
await writeFile(join(out, mode + '-status.json'), JSON.stringify({ scheduleHash, requested: rows.length * repeats, failures }, null, 2) + '\n');
if (failures.length) process.exitCode = 1;
