import { appendFile, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { getEncoding } from 'js-tiktoken';
import { emptyCache, launch, remember, run } from './browser.mjs';
import { local, opus, opusProbe, startLocal } from './model.mjs';
import { measured, pause, swapReady } from './timing.mjs';

const args = process.argv.slice(2);
const modes = (args.find(arg => arg.startsWith('--mode='))?.split('=')[1] ?? 'local,cache,opus').split(',');
if (modes.some(mode => !['local', 'opus', 'cache'].includes(mode))) throw Error('Use local, opus or cache');
const selection = args.find(arg => arg.startsWith('--only='))?.split('=')[1]?.split(',');
const evidenceDir = process.env.FC_EVIDENCE ?? 'evidence/f2';
const ledgerFile = 'evidence/f2/load-budget.jsonl';
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const corpus = (await json(process.env.FC_CORPUS ?? 'fixtures/corpus-f2.json')).filter(entry => !selection || selection.some(s => entry.id.includes(s)));
const profile = await json('fixtures/profile.json');
const items = await json('fixtures/items.json');
const poshmark = await json('fixtures/items-f2-poshmark.json');
const readLedger = () => readFile(ledgerFile, 'utf8').then(body => body.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))).catch(err => {
  if (err.code === 'ENOENT') return [];
  throw err;
});
const parseDate = date => new Date(date).toISOString().slice(0, 10);
const today = parseDate(Date.now());
const state = getEncoding('o200k_base');
const caches = { local: emptyCache(), opus: emptyCache() };
const recipes = new Map();

async function save(path, value) {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

const receiptFile = (entry, mode) => `${evidenceDir}/runs/${entry.id}/${mode}.json`;
const readReceipt = (entry, mode) => json(receiptFile(entry, mode)).catch(err => {
  if (err.code === 'ENOENT') return null;
  throw err;
});
await mkdir(evidenceDir + '/runs', { recursive: true });
await mkdir('evidence/f2', { recursive: true });
const restore = async mode => {
  // Rebuild in run order. Reference bindings and recipes stay independent of Qwen.
  const receipts = (await Promise.all(corpus.map(entry => readReceipt(entry, mode))))
    .filter(Boolean).sort((a, b) => a.at.localeCompare(b.at));
  for (const receipt of receipts) {
    if (mode !== 'cache') remember(caches[mode], receipt.plan);
    for (const { recipe } of receipt.steps) {
      if (!recipe || recipes.has(recipe.family)) continue;
      const { reused, ...description } = recipe;
      recipes.set(recipe.family, description);
    }
  }
};

const prior = await readFile('evidence/load-budget.jsonl', 'utf8').then(body =>
  body.trim().split('\n').map(line => JSON.parse(line)));
const f1Urls = new Set(prior.filter(row => !/^(offline|custom)-/.test(row.entry)).map(row => row.url));
await swapReady();
const browser = await launch();
let runtime;
let stopRequested = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopRequested = true; });
try {
  for (const mode of modes) {
    if (stopRequested) break;
    recipes.clear();
    if (mode === 'cache') {
      await restore('local');
      const pilot = await json('evidence/f2/pilot/runs/custom-select2/local.json').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      remember(caches.local, pilot?.plan);
    }
    await restore(mode);
    if (mode === 'local') {
      runtime = await startLocal({ logPath: evidenceDir + '/runtime.log' });
      await save(evidenceDir + '/local-load.json', runtime.timing);
      if (runtime.timing.error) throw Error(runtime.timing.error);
      const warm = await measured(() => local('Reply with {"ready":"skip"}.', runtime.url, {
        type: 'object', properties: { ready: { const: 'skip' } }, required: ['ready'], additionalProperties: false,
      }));
      await save(evidenceDir + '/local-warmup.json', warm);
      if (warm.error) throw Error(warm.error);
    } else if (mode === 'opus') {
      const preflight = await measured(opusProbe);
      await save(evidenceDir + '/opus-preflight.json', preflight);
      if (preflight.error) throw Error(preflight.error);
    }
    const cache = caches[mode === 'opus' ? 'opus' : 'local'];
    for (const entry of corpus) {
      if (stopRequested) break;
      const priorLoads = (await readLedger()).filter(row => row.url === entry.url).length;
      if (priorLoads >= 3 || mode === 'local' && priorLoads === 2) continue;
      if (await readReceipt(entry, mode)) continue;
      const selectedItem = (entry.id === 'offline-poshmark' ? poshmark : items)[mode === 'cache' ? 1 : 0];
      const data = entry.family === 'offline' ? { ...selectedItem, photo: 'anorha-test.png' } :
        entry.family === 'custom' ? entry.id === 'custom-select2' ? { state: mode === 'cache' ? 'New York' : 'California' } : { date: today } : profile;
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
          const related = ledger.filter(row => row.url === entry.url);
          if (f1Urls.has(entry.url)) throw Error('Entry appeared in F1');
          if (related.length >= 3) throw Error('Three-load budget exhausted');
          if (related.some(row => row.mode === mode)) throw Error('This pass already reserved a load');
          const row = { entry: entry.id, url: entry.url, mode, number: related.length + 1, at: new Date().toISOString() };
          await appendFile(ledgerFile, JSON.stringify(row) + '\n');
          return row;
        } finally {
          await lock.close();
          await unlink(lockPath);
        }
      };
      const receipt = await run(browser, entry, data, { mode, tokenizer: state, reserveLoad, cache, recipes,
        ask: mode === 'local' ? (input, schema) => local(input, runtime.url, schema) : opus });
      await mkdir(`${evidenceDir}/runs/${entry.id}`, { recursive: true });
      await save(receiptFile(entry, mode), receipt);
      if (!receipt.safety.verified && (receipt.steps.length || receipt.safety.writesReleased ||
        receipt.safety.submitEndpointRequests || receipt.safety.commitClicks)) {
        throw Error(`Safety receipt incomplete for ${entry.id}`);
      }
      if (mode !== 'cache') remember(cache, receipt.plan);
      console.log(mode, entry.id, JSON.stringify({ error: receipt.error, gate: receipt.gate, ...receipt.result,
        whole: receipt.cache?.whole, cross: receipt.cache?.crossCompany, rounds: receipt.rounds.length,
        modelError: receipt.rounds[0]?.error, ms: receipt.timing.pageToProven?.ms, safe: receipt.safety.verified }));
      await pause(entry.fixture ? 200 : 900);
    }
    await save(evidenceDir + '/recipes-' + mode + '.json', Object.fromEntries(recipes));
    if (runtime && mode === 'local') {
      const stopped = await measured(runtime.stop);
      await save(evidenceDir + '/local-stop.json', { timing: stopped.timing, error: stopped.error });
      runtime = undefined;
    }
  }
  await save(evidenceDir + '/plans.json', Object.fromEntries(Object.entries(caches).map(([name, cache]) => [name, {
    sections: Object.fromEntries(cache.sections), forms: Object.fromEntries(cache.forms),
  }])));
} finally {
  if (runtime) await runtime.stop();
  await browser.close();
}
