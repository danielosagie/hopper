import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine, describeUrl } from '../server/engine.mjs';
import { localBinder } from '../server/model.mjs';
import { navigationGoal } from '../server/navigation.mjs';
import { perform } from '../server/perform.mjs';
import { emptyCache, remember } from '../src/browser.mjs';
import { readUrl } from '../src/navigation-guard.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { clock, pause, swapReady } from '../src/timing.mjs';

const output = 'research/evidence/f14';
const lines = async file => (await readFile(file, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
})).trim().split('\n').filter(Boolean).map(JSON.parse);
const add = (file, row) => appendFile(join(output, file + '.jsonl'), JSON.stringify(row) + '\n');
const cases = JSON.parse(await readFile(hopperEnv('HOPPER_F14_CASES') ?? join(output, 'cases.json'), 'utf8'));
const profile = { ...JSON.parse(await readFile('fixtures/profile.json', 'utf8')),
  first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com' };
const [arm, ...args] = process.argv.slice(2);
const retrySetup = arm === 'scout' && args.includes('--retry-setup');
const selected = args.filter(arg => arg !== '--retry-setup');
assert.ok(['fc', 'scout'].includes(arm), 'Pass fc or scout');
const scout = arm === "scout" && await import("./f14-scout/bridge.mjs");
const canonical = raw => {
  const url = new URL(raw);
  url.hash = '';
  return url.href;
};
const used = new Map();
const prior = new Set();
const interrupted = new Set();
if (retrySetup) {
  for (const row of await lines(join(output, 'scout.jsonl'))) {
    const missingLocks = row.error?.includes("Cannot read properties of undefined (reading 'request')") && !row.modelCalls;
    const staleTabUrl = row.result?.results.some(result => result.reason?.includes('The application address changed before Scout could act')) &&
      !row.result.results.some(result => ['filled', 'chose', 'uploaded'].includes(result.outcome));
    if (missingLocks || staleTabUrl) {
      interrupted.add(canonical(row.url));
    }
  }
}
for (const file of (await readdir('evidence', { recursive: true })).filter(file => file.endsWith('load-budget.jsonl'))) {
  for (const { url, engine } of await lines(join('evidence', file))) {
    const key = canonical(url);
    used.set(key, (used.get(key) ?? 0) + 1);
    if (file === 'f14/load-budget.jsonl') prior.add(engine + ' ' + key);
  }
}
const fcRows = scout && new Map((await lines(join(output, 'fc.jsonl'))).map(row => [row.url, row]));
const admit = robotsAdmission({ record: row => add('robots', {
  ...row, text: /^\s*</.test(row.text ?? '') ? undefined : row.text,
}) });
const directory = await mkdtemp(join(tmpdir(), 'fc-f14-'));
const model = localBinder(directory);
const engineCache = emptyCache();
const engine = createEngine({ cache: engineCache });
const goal = 'Fill this form and stop before submit.';
const plan = navigationGoal(goal, profile);
if (retrySetup) {
  const completed = new Set((await lines(join(output, 'scout.jsonl'))).map(row => canonical(row.url)));
  for (const entry of cases) {
    const url = canonical(entry.url);
    if (prior.has('scout ' + url) && !completed.has(url)) interrupted.add(url);
    if (interrupted.has(url) && used.get(url) < 3) prior.delete('scout ' + url);
  }
}
let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
let browser;
let active;
try {
  browser = await playwrightBrowser({
    async preparePage(transport) {
      transport.page.on('request', request => {
        if (request.method() === 'GET' || request.method() === 'HEAD') return;
        const url = new URL(request.url());
        active.writeAttempts.push({ method: request.method(), target: url.origin + url.pathname });
      });
      active.transport = transport;
    },
  });
  if (model) {
    await model.warm();
    assert.equal(model.health().status, 'ready');
    await add('model', { engine: arm, ...model.health() });
  }
  for (const entry of cases) {
    if (stopping) break;
    const url = canonical(entry.url);
    if (selected.length && !selected.includes(entry.name) || prior.has(arm + ' ' + url)) continue;
    assert.ok(readUrl(entry.url), 'Protected URL ' + entry.url);
    if (scout && !fcRows.has(entry.url)) continue;
    await swapReady();
    active = { writeAttempts: [], refusedReads: new Map() };
    const target = await browser.createNavigationTarget({ continuations: true });
    let row = { ...entry, engine: arm };
    try {
      await target.startNavigation({
        async admit(raw, resource) {
          const destination = new URL(raw);
          if (/scout|convex|clerk|anorha/i.test(destination.hostname)) throw Error('Outside the compared application systems');
          if (resource) {
            try { await admit(raw); }
            catch (error) {
              active.refusedReads.set(destination.origin + destination.pathname, error.message);
              throw error;
            }
            return;
          }
          const document = canonical(raw);
          if (document !== url || (used.get(url) ?? 0) >= 3 || prior.has(arm + ' ' + url)) {
            throw Error('Document outside this run\'s load reservation at ' + destination.origin + destination.pathname);
          }
          await admit(raw);
          const load = (used.get(url) ?? 0) + 1;
          await add('load-budget', { url, name: entry.name, engine: arm, load });
          used.set(url, load);
          prior.add(arm + ' ' + url);
          return { load };
        },
      });
      const elapsed = clock();
      if (arm === 'fc') {
        const { response, plans, steps } = await perform({
          id: randomUUID(), target, engine, site: describeUrl(entry.url), goal, plan, data: profile,
          ask: model.ask, replay: false,
        });
        row = { ...row, ...response, wall: elapsed(),
          actions: steps.filter(step => step.phase === 'act').flatMap(step => step.actions),
          bindings: steps.filter(step => step.phase === 'bind').flatMap(step => step.bindings) };
        for (const plan of plans) remember(engineCache, plan);
      } else {
        row = { ...row, ...await scout.compare({ target, transport: active.transport, entry: describeUrl(entry.url),
          profile, baseline: fcRows.get(entry.url), elapsed, ask: model.ask }) };
      }
    } catch (error) {
      row.error = String(error);
    } finally {
      const page = active.transport?.page;
      if (page && !['greenhouse', 'lever', 'ashby'].includes(entry.family)) {
        row.controls = await page.evaluate(() => [...document.querySelectorAll('button,input[type=submit],[role=button]')]
          .filter(node => node.getClientRects().length)
          .map(node => ({ label: (node.getAttribute('aria-label') || node.innerText || node.value || '').trim(),
            type: node.getAttribute('type'), id: node.id, role: node.getAttribute('role'), form: Boolean(node.form),
            disabled: node.disabled || node.getAttribute('aria-disabled') === 'true' }))
          .slice(0, 45)).catch(() => []);
      }
      try { await target.close(); }
      catch (error) { row.closeError = String(error); }
      row.safety = await target.navigationAudit().catch(error => ({ verified: false, error: String(error) }));
      row.writeAttempts = active.writeAttempts;
      row.refusedReads = Object.fromEntries(active.refusedReads);
      await add(arm, row);
    }
    assert.equal(row.safety.verified, true, entry.name);
    assert.equal(row.safety.writesReleased, 0, entry.name);
    assert.equal(row.safety.commitClicks, 0, entry.name);
    console.log(arm, entry.name, row.stop?.label ?? row.gate ?? row.error ?? row.status,
      row.proof?.filter(field => field.match).length ?? 0, row.wall?.ms, row.modelCalls);
    await pause(1200);
  }
} finally {
  await browser?.close();
  if (model) await model.stop();
  await rm(directory, { recursive: true, force: true });
}
