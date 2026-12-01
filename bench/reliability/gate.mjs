import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { browser } from '../miniwob/runtime.mjs';
import { compileContract, contractInstructions, observedActions, verifyContract } from './contract.mjs';
import { fromCheckout, frozenManifest, keyFor, readJson, readLines, verifyMiniCheckout } from './bench-input.mjs';

const { values } = parseArgs({ options: {
  campaign: { type: 'string' }, l4: { type: 'string' }, checkout: { type: 'string' },
  chromium: { type: 'string' }, out: { type: 'string' }, retries: { type: 'boolean' }, suite: { type: 'string' },
  'failures-only': { type: 'boolean' },
} });
const { campaign, l4, checkout, chromium } = values;
if (!campaign || !l4 || !checkout || !chromium || !values.out) throw Error('Pass --campaign, --l4, --checkout, --chromium and --out.');
if (values.suite && !['web', 'miniwob'].includes(values.suite)) throw Error('Use --suite web or miniwob.');
const out = resolve(values.out);
const { webInventory, webWorker } = await fromCheckout(l4, 'bench/local/web.mjs');
const { remoteClient, sol } = await fromCheckout(l4, 'bench/remote/models.mjs');
const plan = join(campaign, 'l-shared/l4-runs/matrix/gpt-6.2-sol/plan');
const text = view => view.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
const failures = 36, passes = 102;
const historical = [];
const inventories = new Map();
await mkdir(out, { recursive: true });

for (const suite of ['web', 'miniwob']) {
  const { manifest } = await frozenManifest(campaign, suite);
  if (suite === 'miniwob') verifyMiniCheckout(checkout, manifest);
  const inventory = suite === 'web' ? await webInventory(suite, manifest, campaign) :
    manifest.tasks.flatMap(({ task }) => manifest.seeds.map(seed => ({ task, seed })));
  inventories.set(suite, inventory);
  for (const { task, seed } of inventory) {
    const path = join(plan, suite, task, String(seed), 'receipt.json');
    const row = await readJson(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (row?.outcome === 'submitted' && [0, 1].includes(row.score)) historical.push({ ...row, path });
  }
}
if (historical.filter(row => row.score === 0).length !== failures || historical.filter(row => row.score === 1).length !== passes) {
  throw Error('The archived contract gate cohort differs from 36 failed and 102 passed episodes.');
}

const logPath = join(out, 'gate.jsonl');
const authored = new Map((await readLines(logPath).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
})).map(row => [keyFor(row), row]));
const workDir = await mkdtemp(join(out, 'capture-'));

async function runSuite(suite, openWorker) {
  let worker;
  const client = await remoteClient(sol, false);
  try {
    await client.prepare(AbortSignal.timeout(300_000));
    const selected = historical.filter(row => row.suite === suite && (!values['failures-only'] || row.score === 0))
      .sort((a, b) => a.score - b.score);
    for (const row of selected) {
      const previous = authored.get(keyFor(row));
      if (previous && (!values.retries || !previous.error)) continue;
      const { task, seed, path } = row;
      const directory = await mkdtemp(join(workDir, suite + '-'));
      const started = performance.now();
      const load = loadavg();
      const record = { task, seed, suite, path, load };
      try {
        if (!worker || !worker.available()) {
          await worker?.close();
          worker = openWorker();
          await worker.opened;
        }
        const start = await worker.request('next', { directory, task, seed, deadline: Date.now() + 120_000 });
        const initial = { instruction: start.instruction, view: text(start.view).replace(/^Session .+$/m, '') };
        record.initial = initial;
        const session = await client.session(sol, contractInstructions, AbortSignal.timeout(90_000));
        try {
          const response = await session.ask(JSON.stringify(initial), []);
          Object.assign(record, { rawContract: response.answer, usage: response.usage });
          record.contract = compileContract(response.answer);
        } finally {
          await session.close();
        }
        // The author session is closed before this process reads historical action evidence.
        const actions = row.remoteJournal ? await readLines(join(dirname(path), row.remoteJournal)) : [];
        const evidence = { answer: row.answer, fields: row.evaluation.form?.fields,
          visits: row.evaluation.visits, observedActions: observedActions(actions) };
        record.verdict = verifyContract(record.contract, evidence);
      } catch (error) {
        record.error = error.message;
        record.verdict = { pass: false, failures: [error.message] };
      } finally {
        if (worker?.available()) await worker.request('discard').catch(() => {});
        await rm(directory, { recursive: true, force: true });
      }
      Object.assign(record, { historicScore: row.score, ms: performance.now() - started, loadEnd: loadavg() });
      await appendFile(logPath, JSON.stringify(record) + '\n');
      console.log(JSON.stringify({ task, seed, suite, actual: row.score, accepted: record.verdict.pass,
        ...(record.error && { error: record.error }) }));
    }
  } finally {
    await Promise.all([worker?.close(), client.close()]);
  }
}

process.env.HOPPER_CHROMIUM = chromium;
try {
  const runners = { web: () => webWorker(inventories.get('web'), chromium), miniwob: () => browser(checkout) };
  const selected = values.suite ? [values.suite] : Object.keys(runners);
  const completed = await Promise.allSettled(selected.map(suite => runSuite(suite, runners[suite])));
  for (const result of completed) if (result.status === 'rejected') throw result.reason;
  const journal = await readLines(logPath);
  const rows = [...new Map(journal.map(row => [keyFor(row), row])).values()];
  const summary = {
    failedCohort: failures,
    passedCohort: passes,
    falseAccepts: rows.filter(row => row.historicScore === 0 && row.verdict.pass).length,
    falseRejects: rows.filter(row => row.historicScore === 1 && !row.error && !row.verdict.pass).length,
    errors: rows.filter(row => row.error).length,
    checkedFailures: rows.filter(row => row.historicScore === 0 && !row.error).length,
    checkedPasses: rows.filter(row => row.historicScore === 1 && !row.error).length,
  };
  summary.killed = summary.falseAccepts / failures > 0.20 || summary.falseRejects / passes > 0.05;
  summary.complete = rows.length === failures + passes && !summary.errors;
  await writeFile(join(out, 'gate-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(summary);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
