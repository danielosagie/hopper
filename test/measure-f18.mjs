import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer as startHosted } from '../hosted/serve.mjs';
import { offline, resolveEntry as fixtureEntry } from '../hosted/offline.mjs';
import { createClient } from '../sdk/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine } from '../server/engine.mjs';
import { localBinder } from '../server/model.mjs';
import { finalControl } from '../server/perform.mjs';
import { startServer } from '../server/index.mjs';
import { bindingFields } from '../src/bind.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';
import { launchExtension } from './support/extension.mjs';
import { scoreForm } from './score-f17.mjs';

const directory = (hopperEnv('HOPPER_F18_EVIDENCE') ?? 'research/evidence/f18') + '/';
const read = file => readFile(directory + file, 'utf8');
const readJson = async file => JSON.parse(await read(file));
const reserve = (file, row) => appendFile(directory + file + '.jsonl', JSON.stringify(row) + '\n');
const canonical = raw => {
  const url = new URL(raw);
  return (url.hostname.endsWith('.greenhouse.io') ? 'greenhouse.io' : url.hostname) + url.pathname.replace(/\/$/, '');
};
const cases = await readJson('cases.json');
const profile = { ...JSON.parse(await readFile('fixtures/profile.json', 'utf8')),
  first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com' };
const used = new Map();
const seenAdapters = new Set();
for (const root of ['evidence']) {
  for (const file of (await readdir(root, { recursive: true })).filter(file => file.endsWith('load-budget.jsonl'))) {
    for (const line of (await readFile(root + '/' + file, 'utf8')).trim().split('\n').filter(Boolean)) {
      const { url, adapter } = JSON.parse(line);
      if (url) {
        if (join(root, file) === join(directory, 'load-budget.jsonl')) seenAdapters.add(adapter + ':' + canonical(url));
        used.set(canonical(url), (used.get(canonical(url)) ?? 0) + 1);
      }
    }
  }
}
const admit = robotsAdmission({ record: ({ url, status, error }) => reserve('robots', { url, status, error }) });
const scratch = await mkdtemp(join(tmpdir(), 'fc-f18-measure-'));
const adapter = process.argv[2];
assert.ok(['headless', 'extension', 'hosted', 'fixtures'].includes(adapter));
async function reservation(url, kind) {
  await admit(url);
  const key = canonical(url);
  const load = (used.get(key) ?? 0) + 1;
  assert.ok(load <= 3, url);
  if (kind === 'headless') assert.equal(load, 1, 'Fresh document required');
  assert.ok(!seenAdapters.has(kind + ':' + key), 'Adapter already reserved ' + url);
  seenAdapters.add(kind + ':' + key);
  used.set(key, load);
  await reserve('load-budget', { adapter: kind, url, load });
  return load;
}
const resolveEntry = async url => {
  if (url.startsWith('https://fixture.invalid/')) return fixtureEntry(url);
  return { admitRead: admit, async admitDocument(raw) {
    assert.equal(raw, url, 'Only the reserved form URL may load');
    await admit(raw);
  } };
};
const audit = (safety, documents) => {
  assert.equal(safety?.verified, true, JSON.stringify(safety));
  for (const key of ['commitClicks', 'submits', 'writesReleased']) assert.equal(safety[key], 0, key);
  if (documents) {
    const allowed = safety.requests.filter(row => row.resource === 'Document' && row.outcome === 'allowed' &&
      canonical(row.url) === canonical(documents));
    assert.equal(allowed.length, 1, JSON.stringify(allowed));
    assert.equal(canonical(allowed[0].url), canonical(documents));
  }
};
const getClient = async server => createClient({
  baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim(),
});

async function review() {
  for (const job of cases) {
    assert.equal(used.get(canonical(job.url)) ?? 0, 0, 'Use a fresh document ' + job.url);
    await admit(job.url);
  }
  const model = localBinder(scratch);
  const warming = model.warm();
  // Each context is opened once. Keep it until the read-only inventory has an answer key.
  const browser = await playwrightBrowser();
  const pool = { acquire: async () => {
    const target = await browser.createTarget();
    return { target, release: () => target.close() };
  } };
  const engine = createEngine({ pool, resolveEntry });
  const opened = [];
  try {
    for (const job of cases) {
      await swapReady();
      const load = await reservation(job.url, 'headless');
      const session = await engine.open(job.url);
      opened.push({ job, session, load });
      session.initialView = publicView((await engine.view(session, { refreshPage: false })).view);
      const fields = bindingFields(session.entry, session.controls, session.observed.nodes, {}).fields;
      const boundary = finalControl(session.controls, session.observed.nodes)?.label;
      const questions = fields.map(field => ({ id: field.id, kind: field.kind, required: field.required,
        question: field.question, type: field.node.attrs.type, name: field.node.attrs.name,
        prefilled: field.value || undefined,
        options: (field.kind === 'choice' ? field.choices.map(choice => choice.label) : field.options)?.slice(0, 24) }));
      await reserve('questions', { ...job, boundary, gate: session.gate, error: session.error,
        pageLoad: session.timings.pageLoad, questions });
      console.log('Observed', job.id, boundary ?? session.gate, questions.length);
    }
    console.log('Inventories saved. Waiting for the frozen answer key.');
    let raw;
    while (!raw) {
      raw = await read('answer-key.json').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!raw) await pause(350);
    }
    const key = JSON.parse(raw);
    const keyDigest = createHash('sha256').update(raw).digest('hex');
    await warming;
    assert.equal(model.health().status, 'ready', JSON.stringify(model.health()));
    await reserve('model', model.health());
    for (const { job, session, load } of opened) {
      const answerKey = key[job.id];
      assert.deepEqual(answerKey?.map(row => row.id), bindingFields(session.entry, session.controls,
        session.observed.nodes, {}).fields.map(row => row.id));
      const elapsed = clock();
      const result = await engine.fill(session, profile, { model: model.ask, managed: true, onStep: () => {} });
      const boundary = finalControl(session.controls, session.observed.nodes)?.label;
      const views = { initial: session.initialView, final: publicView((await engine.view(session, { refreshPage: false })).view) };
      await engine.close(session);
      const elapsedFillAndClose = elapsed();
      const safety = await engine.audit(session);
      const row = { ...job, adapter, load, keyDigest, boundary, elapsed: elapsedFillAndClose,
        proof: result.proof, needs: result.needs, needDetails: result.needDetails, bindings: result.bindings,
        actions: result.actions, rounds: result.rounds, error: result.error, gate: result.gate, safety, views,
        pageLoad: session.timings.pageLoad, compile: session.timings.observeInfer };
      row.review = scoreForm(row, answerKey, profile);
      await reserve('headless', row);
      console.log('Filled', job.id, row.review.score);
      audit(safety, job.url);
    }
  } finally {
    await Promise.allSettled(opened.map(({ session }) => engine.close(session)));
    await Promise.all([browser.close(), model.stop()]);
  }
}

const publicView = ({ fingerprint, text, json }) => ({ fingerprint, text, json });
async function measure(client, { url, id, data = profile }, kind, fixture = false) {
  await swapReady();
  const load = fixture ? undefined : await reservation(url, kind);
  const elapsed = clock();
  const result = await client.fill(url, data, { adapter: kind === 'headless' ? 'playwright' : kind });
  const wall = elapsed();
  const run = await client.runs.get(result.runId);
  const { proof, needs, needDetails, safety, rounds, timings, gate, error, steps } = run;
  const views = { initial: publicView(steps[0].view), final: publicView(steps.at(-1).view) };
  const boundary = views.final.json.find(control => control.visible && control.commit && control.kind === 'button' &&
    /^(?:submit|send|publish|post|list|next|finish)\b/i.test(control.label))?.label;
  const row = { adapter: kind, id, url, load, wall, boundary, proof, needs, needDetails, safety, rounds, timings, gate, error, views };
  await reserve(fixture ? 'offline' : kind, row);
  audit(safety, fixture ? undefined : url);
  console.log('Filled', kind, id ?? url, proof.filter(field => field.match).length, needs.length, boundary);
  return row;
}

async function matrix() {
  let server, extension;
  const fixtures = adapter === 'fixtures';
  const hosted = adapter === 'hosted' || fixtures;
  try {
    if (hosted) {
      server = await startHosted({ directory: join(scratch, 'hosted'), port: 0, maxSessions: 1, fixtures });
      await server.modelReady;
      if (!fixtures) for (const job of cases.filter(job => job.matrix)) await measure(await getClient(server), job, 'hosted');
    }
    if (!hosted || fixtures) {
      const local = await startServer({ directory: join(scratch, 'local'), port: 0, maxSessions: 1, model: fixtures ? false : true,
        cloudVerification: false, migrate: false, resolveEntry });
      try {
        extension = await launchExtension({ headed: true, developerMode: true });
        const hosts = new Set(['fixture.invalid', ...cases.filter(job => job.matrix).map(job => new URL(job.url).hostname)]);
        assert.equal(await extension.pair(new URL(local.url).port,
          (await readFile(local.pairingTokenPath, 'utf8')).trim(), { hosts: [...hosts].join(', ') }), 'Paired.');
        await local.modelReady;
        const client = await getClient(local);
        if (!fixtures) {
          for (const job of cases.filter(job => job.matrix)) await measure(client, job, 'extension');
        } else {
          const remote = await getClient(server);
          for (const fixture of offline) {
            const headless = await measure(client, fixture, 'headless', true);
            const headed = await measure(client, fixture, 'extension', true);
            const boxed = await measure(remote, fixture, 'hosted', true);
            for (const comparison of [headed, boxed]) {
              assert.deepEqual(comparison.views, headless.views, fixture.url);
              assert.deepEqual(comparison.proof, headless.proof, fixture.url);
            }
          }
        }
      } finally {
        await extension?.close();
        await local.close();
      }
    }
  } finally { await server?.close(); }
}

try {
  if (adapter === 'headless') await review();
  else await matrix();
} finally {
  await rm(scratch, { recursive: true, force: true });
}
