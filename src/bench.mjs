import { appendFile, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { getEncoding } from 'js-tiktoken';
import { launch, run } from './browser.mjs';
import { local, opus, startLocal } from './model.mjs';
import { measured, pause, swapReady } from './timing.mjs';

const args = process.argv.slice(2);
const modes = (args.find(arg => arg.startsWith('--mode='))?.split('=')[1] ?? 'local,opus,cache').split(',');
if (modes.some(mode => !['local', 'opus', 'cache'].includes(mode))) throw Error('Use local, opus or cache');
const selection = args.find(arg => arg.startsWith('--only='))?.split('=')[1]?.split(',');
const evidenceDir = process.env.FC_EVIDENCE ?? 'evidence';
const ledgerFile = 'evidence/load-budget.jsonl';
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const corpus = (await json('fixtures/corpus.json')).filter(entry => !selection || selection.some(s => entry.id.includes(s)));
const profile = await json('fixtures/profile.json');
const items = await json('fixtures/items.json');
const readLedger = () => readFile(ledgerFile, 'utf8').then(body => body.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))).catch(err => {
  if (err.code === 'ENOENT') return [];
  throw err;
});
const parseDate = date => new Date(date).toISOString().slice(0, 10);
const today = parseDate(Date.now());
const state = getEncoding('o200k_base');
const plans = new Map();

async function save(path, value) {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

function remember(plan) {
  if (!plan) return;
  if (!plans.has(plan.fingerprint)) plans.set(plan.fingerprint, []);
  plans.get(plan.fingerprint).push(plan);
}

function findPlan(entry, fp) {
  const available = plans.get(fp.hash) ?? [];
  return available.find(plan => plan.source !== entry.id && plan.model === 'opus') ??
    available.find(plan => plan.source !== entry.id) ?? available.find(plan => plan.model === 'opus') ?? available[0];
}

const receiptFile = (entry, mode) => `${evidenceDir}/runs/${entry.id}/${mode}.json`;
const readReceipt = (entry, mode) => json(receiptFile(entry, mode)).catch(err => {
  if (err.code === 'ENOENT') return null;
  throw err;
});
await mkdir(evidenceDir + '/runs', { recursive: true });
for (const entry of corpus) {
  for (const mode of ['local', 'opus']) remember((await readReceipt(entry, mode))?.plan);
}

await swapReady();
const browser = await launch();
let runtime;
try {
  for (const mode of modes) {
    if (mode === 'local') {
      runtime = await startLocal();
      await save(evidenceDir + '/local-load.json', runtime.timing);
      if (runtime.timing.error) { console.error(runtime.timing.error); runtime = undefined; continue; }
    }
    for (const entry of corpus) {
      const old = await readReceipt(entry, mode);
      if (old) continue;
      const earlier = await readReceipt(entry, 'local') ?? await readReceipt(entry, 'opus');
      if (earlier?.gate && (/captcha|account gate/i.test(earlier.gate) || entry.family === 'workday')) {
        console.log(mode, entry.id, 'skipped', earlier.gate);
        continue;
      }
      const selectedItem = mode === 'cache' ? items[1] : items[0];
      const data = entry.family === 'offline' ? { ...selectedItem, photo: 'anorha-test.png' } :
        entry.family === 'custom' ? entry.id === 'custom-select2' ? { state: 'California' } : { date: today } : profile;
      if (entry.fixture) entry.html = await readFile('fixtures/' + entry.fixture, 'utf8');
      const reserveLoad = async () => {
        const lockPath = ledgerFile + '.lock';
        let lock;
        for (let retry = 0; retry < 100 && !lock; retry++) {
          try { lock = await open(lockPath, 'wx'); }
          catch (err) {
            if (err.code !== 'EEXIST') throw err;
            await pause(25);
          }
        }
        if (!lock) throw Error('Load ledger is locked');
        try {
          const ledger = await readLedger();
          const related = ledger.filter(row => row.entry === entry.id || row.url === entry.url);
          if (related.length >= 3) throw Error('Three-load budget exhausted');
          if (related.some(row => row.mode === mode)) throw Error('This pass already reserved a load');
          const row = { entry: entry.id, url: entry.url, mode, at: new Date().toISOString() };
          await appendFile(ledgerFile, JSON.stringify(row) + '\n');
        } finally {
          await lock.close();
          await unlink(lockPath);
        }
      };
      const receipt = await run(browser, entry, data, { mode, tokenizer: state, reserveLoad,
        ask: mode === 'local' ? (input, allowed) => local(input, runtime.url, allowed) : opus,
        findPlan: fp => findPlan(entry, fp) });
      await mkdir(`${evidenceDir}/runs/${entry.id}`, { recursive: true });
      await save(receiptFile(entry, mode), receipt);
      remember(receipt.plan);
      console.log(mode, entry.id, receipt.error ?? receipt.gate ?? receipt.result, receipt.cache ?? '',
        'rounds', receipt.rounds.length, 'safe', receipt.safety.verified);
      await pause(entry.fixture ? 200 : 900);
    }
    if (runtime && mode === 'local') {
      const stopped = await measured(runtime.stop);
      await save(evidenceDir + '/local-stop.json', { timing: stopped.timing, error: stopped.error });
      runtime = undefined;
    }
  }
  await save(evidenceDir + '/plans.json', Object.fromEntries(plans));
} finally {
  if (runtime) await runtime.stop();
  await browser.close();
}
