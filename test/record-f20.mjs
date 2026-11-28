import { hopperEnv } from '../src/env.mjs';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openStore } from '../server/store.mjs';
import { startServer } from '../server/index.mjs';
import { launch, playwrightBrowser } from '../server/browser-adapter.mjs';
import { documentKey } from '../server/task-boards.mjs';
import { createClient } from '../sdk/index.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { campaignLoads } from './campaign-loads.mjs';
import { hostPressure, pause, swapReady } from '../src/timing.mjs';
import { passBudget, pressureSlots } from '../server/task-timing.mjs';

const clustered = process.argv.includes('--clustered');
if (!process.env.DISPLAY || !clustered && process.env.DISPLAY !== ':0') throw Error('Use a dedicated display for the headed recording.');
const scratch = hopperEnv('HOPPER_F20_SCRATCH') ?? await mkdtemp(join(tmpdir(), 'fc-f20-live-'));
const directory = resolve(hopperEnv('HOPPER_F20_EVIDENCE') ?? 'research/evidence/f20');
const followup = process.argv.includes('--followup');
const prefilled = clustered || process.argv.includes('--prefilled');
const continued = prefilled && process.argv.includes('--continue');
const proofReplay = clustered && process.argv.includes('--replay-proof');
const revisit = followup || continued || proofReplay;
const campaign = prefilled ? await campaignLoads(join(directory, 'load-budget.jsonl')) : undefined;
await mkdir(scratch, { recursive: true });
const boardInput = join(directory, 'task.json');
const record = resolve(scratch, 'video');
const state = hopperEnv('HOPPER_F20_STATE') ?? resolve(scratch, 'state');
const json = async name => JSON.parse(await readFile(join(directory, name), 'utf8'));
const save = (name, data) => writeFile(join(directory, name), JSON.stringify(data, null, 2) + '\n');
const append = (name, data) => appendFile(join(directory, name), JSON.stringify(data) + '\n');
const event = (name, data = {}) => appendFile(join(scratch, revisit ? 'video-followup.jsonl' : 'video.jsonl'), JSON.stringify({ name, at: Date.now(), ...data }) + '\n');
await event('runner', { scratch });
console.log('Scratch:', scratch);

const ledgers = new Set();
const used = new Map();
if (!campaign) for (const root of ['../fc/evidence', '../fc-extsafe/evidence', '../fc-service/evidence']) {
  for (const file of (await readdir(root, { recursive: true })).filter(file => file.endsWith('load-budget.jsonl'))) {
    const raw = await readFile(join(root, file), 'utf8');
    const hash = createHash('sha256').update(raw).digest('hex');
    if (ledgers.has(hash)) continue;
    ledgers.add(hash);
    const listed = new Map();
    for (const line of raw.split('\n').filter(Boolean)) {
      const { url, load } = JSON.parse(line);
      if (!url) continue;
      const key = documentKey(url);
      const history = listed.get(key) ?? { count: 0, max: 0 };
      history.count++;
      history.max = Math.max(history.max, load ?? 0);
      listed.set(key, history);
    }
    for (const [key, history] of listed) used.set(key, Math.max(used.get(key) ?? 0, history.max, history.count));
  }
}

let dashboard;
let service;
let loadTimer;
const width = 1080;
const height = 700;
const args = ['--ozone-platform=x11', '--window-size=1180,740'];
const recordVideo = { dir: record, size: { width, height } };
const admitted = robotsAdmission({ record: row => append('robots.jsonl', { ...row,
  text: /^\s*</.test(row.text ?? '') ? undefined : row.text }) });
const admitNavigation = async url => {
  await swapReady();
  await admitted(url);
};
async function reserveTaskDocument(url, id) {
  if (proofReplay) throw Error('No public document can load during proof replay.');
  if (campaign) return campaign.reserve(url, { id, fresh: true });
  const key = documentKey(url);
  const prior = used.get(key) ?? 0;
  if (prior >= 3) throw Error('Campaign load budget exhausted for ' + key);
  used.set(key, prior + 1);
  const row = { url, id, load: prior + 1, at: new Date().toISOString() };
  await append('load-budget.jsonl', row);
  return { load: row.load };
}
const watched = new Set();
process.once('SIGTERM', async () => {
  await service?.close();
  await dashboard?.close();
});
const preparePage = async ({ page }) => {
  const at = Date.now();
  const video = basename(await page.video().path());
  watched.add(page);
  const mark = (name, data) => event(name, { video, ...data }).catch(console.error);
  await mark('browser-open', { at });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && frame.url() !== 'about:blank') mark('document', { url: frame.url() });
  });
  page.on('close', () => { watched.delete(page); mark('browser-close'); });
};

function fakeAnswer(group) {
  const options = group.options?.filter(option => !/^(?:select|choose)\b/i.test(option));
  const decline = options?.find(option => /decline to (?:self.identify|answer|disclose)|prefer not to (?:say|answer|disclose|self.identify)|do not (?:wish|want) to (?:answer|self.identify|disclose)|don't wish to/i.test(option));
  const question = group.question.toLowerCase();
  if (group.kind === 'toggle') return;
  if (decline) return decline;
  if (/pronouns/.test(question) && group.kind === 'text') return 'they/them';
  if (/preferred name/.test(question) && group.kind === 'text') return 'Anorha';
  if (/determin|require|need|future/.test(question) && /sponsor/.test(question)) return options?.find(option => /^no$/i.test(option)) ?? 'No';
  if (/authori[sz]ed to work in the united states/.test(question)) return options?.find(option => /^yes$/i.test(option)) ?? 'Yes';
}

const normalizedQuestion = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';

function recordedAnswers(task, key) {
  const patterns = Object.entries(key.patterns).map(([topic, pattern]) => [topic, new RegExp(pattern)]);
  return task.answersNeeded.filter(group => group.clustered).flatMap(group => {
    const topics = group.variants.map(({ question }) => patterns.find(([, pattern]) => pattern.test(normalizedQuestion(question)))?.[0]);
    if (!topics[0] || !topics.every(topic => topic === topics[0])) return [];
    const value = key.facts[topics[0]];
    return value && (!group.options?.length || group.options.includes(value)) ? [{ group, value }] : [];
  }).slice(0, 5);
}

async function waitForRecording(deadline, stage) {
  for (;;) {
    const pressure = await hostPressure();
    const ready = pressureSlots(pressure, 2) === 2;
    const expired = Date.now() >= deadline;
    await append('start-gate.jsonl', { at: new Date().toISOString(), stage, ...pressure, ready, expired });
    if (ready || expired) return;
    console.log('Recording starts when load is below 6 and swap is below 50%:', JSON.stringify(pressure));
    await pause(Math.min(60000, deadline - Date.now()));
  }
}

try {
  const gateDeadline = Date.now() + 2 * 60 * 60 * 1000;
  if (clustered && !revisit) {
    const input = await json('task.json');
    if (input.sources.length !== 15 || input.sources.some(url => campaign.used(url))) throw Error('Expected 15 fresh board URLs.');
    await waitForRecording(gateDeadline, 'launch');
  }
  await swapReady();
  if (continued) {
    const first = await json('final.json');
    if (first.error?.code !== 'task_wall_time_limit') throw Error('The recorded task did not reach its wall limit.');
    const store = openStore(state, { migrate: false, recover: false });
    try {
      const task = store.tasks().find(row => row.id === first.id);
      if (task?.status !== 'limited' || !task.applications?.length) throw Error('The saved task cannot continue.');
      for (const unit of task.applications.filter(row => row.status === 'skipped')) {
        unit.status = 'pending';
        delete unit.error;
      }
      for (const board of task.boards) {
        board.roleCount = board.roles?.length ?? board.roleCount;
        delete board.roles;
      }
      for (const app of task.applications) delete app.role.requirements;
      for (const role of task.roles) delete role.requirements;
      task.status = 'applying';
      delete task.error;
      delete task.finishedAt;
      task.limits.wallMs = 900000;
      task.passes.push({ kind: 'recording continuation', startedAt: Date.now() });
      store.saveTask(task);
    } finally { store.close(); }
  }
  if (proofReplay) {
    const review = await json('proof-replay-key.json');
    const store = openStore(state, { migrate: false, recover: false });
    try {
      const task = store.tasks().find(row => row.id === review.task);
      if (task?.status !== 'complete') throw Error('Expected a completed task to replay.');
      task.refills = review.applications.map(({ applicationId }) => ({ applicationId, status: 'pending', attempts: [] }));
      if (task.refills.some(({ applicationId }) => !task.applications.find(app => app.role.id === applicationId)?.result?.commitControl)) {
        throw Error('Expected an audited Submit control for every replay.');
      }
      task.status = 'refilling';
      delete task.finishedAt;
      const workloads = { applications: task.refills.length };
      task.passes.push({ kind: 'proof replay', startedAt: Date.now(), workloads, activeMs: 0, throttledMs: 0 });
      task.limits.wallMs = passBudget(workloads, 3);
      store.saveTask(task);
    } finally { store.close(); }
  }
  service = await startServer({ directory: state, port: 0, model: !revisit, cloudVerification: false, admitNavigation, reserveTaskDocument,
    browser: () => playwrightBrowser({ headed: true, args, recordVideo, preparePage }) });
  await service.modelReady;
  const token = (await readFile(service.tokenPath, 'utf8')).trim();
  const client = createClient({ baseUrl: service.url, token });
  const modelDeadline = Date.now() + 360000;
  let health = (await client.health()).model;
  while (!revisit && health.status !== 'ready' && Date.now() < modelDeadline) {
    await pause(1000);
    health = (await client.health()).model;
  }
  console.log('Model:', health.status);
  if (!revisit && health.status !== 'ready') throw Error(health.error ?? 'The recording requires the local model.');
  if (clustered) {
    const sample = () => hostPressure().then(pressure => event('load-sample', pressure)).catch(console.error);
    await sample();
    loadTimer = setInterval(sample, 5000);
    loadTimer.unref();
  }
  dashboard = await launch(args, true);
  const context = await dashboard.newContext({ viewport: { width, height }, recordVideo });
  const started = Date.now();
  const page = await context.newPage();
  await event('dashboard-open', { at: started, video: basename(await page.video().path()) });
  const initialTask = revisit ? await json('initial.json') : undefined;
  await page.goto(service.url + '/#tasks' + (revisit ? '/' + initialTask.id : ''));
  await page.getByLabel('Local bearer token').fill(token);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  if (!revisit) {
    await page.getByLabel('Task JSON file').setInputFiles(boardInput);
    await pause(1000);
    if (clustered) await waitForRecording(gateDeadline, 'task');
    await event('start-task');
    await page.getByRole('button', { name: 'Start task' }).click();
    await page.waitForURL(/#tasks\/[a-f0-9-]+$/);
  }
  if (continued || proofReplay) await event('start-task');
  const id = page.url().split('/').at(-1);
  console.log('Task:', id);
  console.log('Dashboard:', service.url + '/#tasks/' + id);
  await event('task-id', { id });

  async function completed() {
    let previous;
    for (;;) {
      const task = await client.tasks.get(id);
      const text = JSON.stringify([task.status, task.progress, task.modelCalls]);
      if (previous !== text) { previous = text; console.log(text); }
      if (['complete', 'limited'].includes(task.status)) return task;
      await pause(850);
    }
  }
  const initial = await completed();
  if (!revisit) await save('initial.json', initial);
  else if (followup) await save('first-refill.json', initial);
  await event('initial-complete', { progress: initial.progress });
  if (prefilled && (!clustered || proofReplay)) {
    const why = page.locator('summary').filter({ hasText: 'Why this role' }).first();
    if (await why.count()) await why.click();
    await event('queue-review');
    await pause(3800);
    const openReasons = page.locator('details[open] > summary').filter({ hasText: 'Why this role' }).first();
    if (await openReasons.count()) await openReasons.click();
    await pause(2500);
  }
  await pause(2300);
  const previous = followup ? await json('typed-answers.json') : {};
  const shared = (followup ? initialTask : initial).answersNeeded
    .filter(group => new Set(group.occurrences.map(row => row.applicationId)).size > 1);
  const visible = new Map(initial.answersNeeded.map(group => [group.id, group]));
  const selectedGroups = followup ? shared.filter(group => fakeAnswer(group) !== undefined).slice(0, 5)
    .filter(group => !Object.hasOwn(previous, group.id) && visible.has(group.id)) : shared;
  const chosen = clustered && !proofReplay ? recordedAnswers(initial, await json('question-key.json')) : (prefilled ? [] : selectedGroups).flatMap(group => {
    const value = fakeAnswer(group);
    return value === undefined ? [] : [{ group, value }];
  }).slice(0, 5);
  if (!prefilled || clustered && !proofReplay) await save('typed-answers.json', { ...previous, ...Object.fromEntries(chosen.map(({ group, value }) => [group.id,
    { question: group.question, options: group.options, value, variants: group.variants, occurrences: group.occurrences }])) });
  if ((!prefilled || clustered) && chosen.length) console.log('Shared questions and typed answers:', chosen.map(({ group, value }) => [group.question, value]).join(' | '));
  if (chosen.length && initial.status === 'complete') {
    await event('type-answers');
    const more = page.locator('form.task-answers > details');
    if (await more.count() && await more.getAttribute('open') === null) await more.locator('summary').click();
    for (const { group, value } of chosen) {
      const input = page.locator('#answer-' + group.id);
      if (clustered) {
        await input.locator('..').scrollIntoViewIfNeeded();
        await pause(1300);
      }
      if (typeof value === 'boolean' || await input.evaluate(el => el.tagName === 'SELECT')) {
        await input.selectOption(typeof value === 'boolean' ? value ? 'Yes' : 'No' : value);
      } else await input.pressSequentially(value, { delay: 28 });
      await pause(200);
    }
    await page.getByRole('button', { name: 'Save answers and refill' }).click();
    await event('refill-posted');
    await page.getByText('Refilling applications with your answers…').waitFor({ timeout: 5000 }).catch(() => {});
    await pause(900);
  }
  const final = await completed();
  await save('final.json', final);
  await event('refills-complete', { progress: final.progress });
  await pause(1800);
  const ids = new Set([
    ...[...initial.applications, ...final.applications].flatMap(app => [app.runId, ...app.attempts.map(attempt => attempt.runId)]),
    ...(final.refills ?? []).flatMap(app => app.attempts.map(attempt => attempt.runId)),
  ].filter(Boolean));
  const runs = revisit ? await json('runs.json') : [];
  for (const run of runs) ids.delete(run.id);
  for (const runId of ids) {
    const run = await client.runs.get(runId).catch(() => undefined);
    if (!run) continue;
    const { id, url, status, stop, proof, needDetails, screenshot, error, gate, safety, modelCalls, timings } = run;
    runs.push({ id, url, status, stop, proof, needDetails, screenshot, error, gate, safety, modelCalls, timings });
  }
  await save('runs.json', runs);
  const sample = final.applications.find(app => app.commitControl && app.refill === 'done' && app.proof.matched > 0) ??
    final.applications.find(app => app.commitControl && app.proof.matched > 0);
  if (sample) {
    const link = page.locator('a[href="#runs/' + sample.runId + '"]');
    await link.click();
    await page.getByRole('heading', { name: 'Submission audit' }).scrollIntoViewIfNeeded();
    await event('proof-view', { run: sample.runId });
    await page.screenshot({ path: join(directory, 'proof-dashboard.png'), fullPage: false });
    await pause(2500);
    const fieldProof = page.getByRole('heading', { name: 'Field proof' });
    await fieldProof.evaluate(node => window.scrollTo({ top: node.offsetTop - 85, behavior: 'smooth' }));
    await pause(1600);
    const fieldRows = fieldProof.locator('..').locator('tbody tr');
    for (let row = 7; row < await fieldRows.count(); row += 7) {
      await fieldRows.nth(row).evaluate(node => window.scrollBy({
        top: node.getBoundingClientRect().top - 142, behavior: 'smooth',
      }));
      await pause(1500);
    }
  }
  await event('dashboard-end');
  await context.close();
} finally {
  clearInterval(loadTimer);
  await dashboard?.close();
  await service?.close();
  console.log('Recording files:', scratch, 'Open recorded forms:', watched.size);
}
