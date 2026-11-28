import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine, describeUrl } from '../server/engine.mjs';
import { localBinder } from '../server/model.mjs';
import { finalControl } from '../server/perform.mjs';
import { openStore } from '../server/store.mjs';
import { verificationQueue } from '../server/verification.mjs';
import { bindingFields } from '../src/bind.mjs';
import { verifyWithOpus } from '../src/model.mjs';
import { readUrl } from '../src/navigation-guard.mjs';
import { planScope } from '../src/plan-state.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';

const directory = 'research/evidence/f17';
const json = async file => JSON.parse(await readFile(join(directory, file), 'utf8'));
const append = (file, row) => appendFile(join(directory, file + '.jsonl'), JSON.stringify(row) + '\n');
const lines = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const cases = await json(process.argv[2] ?? 'cases.json');
const profile = { ...JSON.parse(await readFile('fixtures/profile.json', 'utf8')),
  first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com' };
const documentKey = raw => {
  const url = new URL(raw);
  const domain = url.hostname.endsWith('.greenhouse.io') ? 'greenhouse.io' : url.hostname;
  return domain + url.pathname.replace(/\/$/, '');
};
const used = new Map();
for (const ledger of (await readdir('evidence', { recursive: true })).filter(file => file.endsWith('load-budget.jsonl'))) {
  for (const { url } of await lines(join('evidence', ledger))) {
    if (url) used.set(documentKey(url), (used.get(documentKey(url)) ?? 0) + 1);
  }
}
for (const { url } of cases) {
  assert.ok(readUrl(url), url);
  assert.equal(used.get(documentKey(url)) ?? 0, 0, 'Use a fresh document ' + url);
}
const admit = robotsAdmission({ record: row => append('robots', {
  ...row, text: /^\s*</.test(row.text ?? '') ? undefined : row.text,
}) });
const scratch = await mkdtemp(join(tmpdir(), 'fc-f17-'));
const model = localBinder(scratch);
const store = openStore(scratch, { migrate: false });
const verification = verificationQueue(store, verifyWithOpus);
const engine = createEngine({});
const browser = await playwrightBrowser();
const targets = new Set();

async function open(entry, visit) {
  await swapReady();
  const id = randomUUID();
  const audit = new Map();
  const target = await browser.createNavigationTarget({ continuations: true });
  targets.add(target);
  try {
    await target.startNavigation({
      async admit(raw, resource) {
        const url = new URL(raw);
        if (/scout|convex|clerk|anorha/i.test(url.hostname)) throw Error('Outside the public application systems');
        try { await admit(raw); }
        catch (error) {
          audit.set(url.origin + url.pathname, error.message);
          throw error;
        }
        if (resource) return;
        const key = documentKey(raw);
        if (raw !== entry.url || (used.get(key) ?? 0) !== visit - 1 || visit > 3) {
            throw Error('Document outside this visit reservation at ' + url.origin + url.pathname);
        }
        used.set(key, visit);
        await append('load-budget', { url: raw, id: entry.id, load: visit });
        return { load: visit };
      },
    });
    const landing = await target.readNavigation(entry.url);
    const site = describeUrl(entry.url);
    const session = await engine.prepare(site, target, id, landing);
    const stop = finalControl(session.controls, session.observed.nodes)?.label;
    const fields = bindingFields(site, session.controls, session.observed.nodes, {}).fields;
    const questions = fields.map(field => ({
      id: field.id, kind: field.kind, question: field.question, label: field.label, required: field.required,
      name: field.node.attrs.name, inputId: field.node.attrs.id, type: field.node.attrs.type,
      prefilled: field.value || undefined,
      options: field.kind === 'choice' ? field.choices.map(choice => choice.label) : field.options,
    }));
    const preflight = { ...entry, visit, heading: landing.heading, http: landing.status, gate: session.gate, stop, questions };
    if (visit === 1) await append('questions', preflight);
    console.log('Open', visit, entry.id, landing.status, stop ?? session.gate, questions.length);
    return { entry, target, session, stop, audit, preflight };
  } catch (error) {
    await target.close().catch(() => {});
    targets.delete(target);
    await append('failures', { ...entry, visit, error: String(error), safety: await target.audit().catch(() => null) });
    throw error;
  }
}

async function fill(opened, visit, keyDigest) {
  const { entry, target, session, stop, audit } = opened;
  const scope = planScope(entry.url, profile);
  const previous = store.latestPlan(scope);
  const started = clock();
  let result;
  let finalBoundary;
  try {
    result = await engine.fill(session, profile, { model: model.ask, managed: true, previous });
    finalBoundary = finalControl(session.controls, session.observed.nodes)?.label;
  } finally {
    await target.close();
    targets.delete(target);
  }
  const safety = await target.audit();
  const { managed, proof, needs, needDetails, bindings, actions, rounds, cache, error, gate } = result;
  const row = { ...entry, visit, keyDigest, boundary: stop, finalBoundary, gate, error, elapsed: started(),
    cohort: process.argv[4], proof, needs, needDetails, bindings, actions, rounds, cache,
    repairs: managed?.repairs, safety, refused: Object.fromEntries(audit) };
  await append(visit === 1 ? 'first' : 'second', row);
  assert.equal(safety.verified, true, entry.id);
  assert.equal(safety.writesReleased, 0, entry.id);
  assert.equal(safety.commitClicks, 0, entry.id);
  assert.equal(safety.submits, 0, entry.id);
  assert.equal(safety.blockedFormSubmits, 0, entry.id);
  if (managed && !error && visit === 1) {
    store.commitPlan({ ...managed, scope, host: session.entry.host, fingerprint: session.shape.hash, previous, runId: session.runId });
    verification.schedule(session.runId);
  }
  console.log('Fill', visit, entry.id, proof.filter(row => row.match).length, needs.length, rounds.length, error ?? '');
}

try {
  const warming = model.warm();
  const opened = [];
  for (let i = 0; i < cases.length; i += 3) {
    const batch = await Promise.allSettled(cases.slice(i, i + 3).map(entry => open(entry, 1)));
    for (const result of batch) {
      if (result.status === 'fulfilled') opened.push(result.value);
      else console.error(result.reason.message);
    }
    await pause(400);
  }
  assert.ok(opened.length, 'No form opened for review');
  console.log('Waiting for the reviewed answer key');
  const answerFile = process.argv[3] ?? 'answer-key.json';
  let raw;
  for (;;) {
    raw = await readFile(join(directory, answerFile), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (raw) break;
    await pause(500);
  }
  const key = JSON.parse(raw);
  const digest = createHash('sha256').update(raw).digest('hex');
  for (const { preflight, entry } of opened) {
    assert.deepEqual(key[entry.id]?.map(field => [field.id, field.kind, field.question]),
      preflight.questions.map(field => [field.id, field.kind, field.question]), entry.id);
    assert.ok(key[entry.id].every(field => field.answer === null || Object.hasOwn(profile, field.answer)), entry.id);
  }
  await warming;
  assert.equal(model.health().status, 'ready', JSON.stringify(model.health()));
  await append('model', model.health());
  for (const item of opened) await fill(item, 1, digest);
  await verification.idle();
  for (const { entry } of opened) {
    const prior = store.latestPlan(planScope(entry.url, profile));
    if (prior) await append('verification', { id: entry.id, ...prior.check, changes: prior.changes ?? [],
      states: Object.fromEntries([...Map.groupBy(prior.sections.flatMap(section => section.fields).filter(field => field.state),
        field => field.state)].map(([state, fields]) => [state, fields.length])) });
    await pause(950);
    await fill(await open(entry, 2), 2, digest);
  }
} finally {
  await Promise.allSettled([...targets].map(target => target.close()));
  await browser.close();
  await model.stop();
  store.close();
  await rm(scratch, { recursive: true, force: true });
}
