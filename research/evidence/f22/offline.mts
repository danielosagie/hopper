import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '../../../anorha-tray-wt-compiler-20261124');
const campaign = resolve(import.meta.dirname, '../../task-compiler-2026-11-24');
const fc = process.env.ANORHA_FC_EVIDENCE_ROOT ?? resolve(import.meta.dirname, '../fc');
const load = (file: string) => import(pathToFileURL(join(repo, file)).href);
const { learnOnce } = await load('src/platforms/learn-once.ts');
const { PlatformRegistry } = await load('src/platforms/registry.ts');
const { saveTaskDraft } = await load('src/platforms/task-draft.ts');
const { learnManifest } = await load('tests/helpers/learn-once-fixture.ts');
const { poshmarkTaskHtml } = await load('tests/helpers/taskrun-poshmark.ts');
const { strictReplay } = await load('scripts/fc-strict-replay.ts');
const { LEARNED_SELLER_LISTINGS } = await load('src/platforms/learned-site-rules.ts');
const { launch } = await import(pathToFileURL(join(fc, 'server/browser-adapter.mjs')).href);
const read = (file: string) => readFileSync(file, 'utf8');
const home = mkdtempSync(join(tmpdir(), 'f22-proof-'));
const packRoot = join(home, 'platforms');
const registry = new PlatformRegistry({ bundledDirectory: join(repo, 'platforms'), overlayDirectory: packRoot, registryDirectory: null });
const facebook = 'facebook_marketplace';
const poshmark = 'poshmark_com';
const facebookEntry = 'https://www.facebook.com/marketplace/create/item';
const poshmarkEntry = 'https://poshmark.com/create-listing';
const manifest = { ...learnManifest(), id: poshmark, name: 'Poshmark', urls: { ...LEARNED_SELLER_LISTINGS[poshmark], patterns: ['*://*.poshmark.com/*'] } };
mkdirSync(join(packRoot, poshmark), { recursive: true });
writeFileSync(join(packRoot, poshmark, 'manifest.json'), JSON.stringify(manifest));
registry.reload();
assert.ok(registry.packFor(facebook));
assert.ok(registry.packFor(poshmark));
const facebookPath = join(campaign, 'c8-evidence/pipeline/replay.html');
const facebookHtml = read(facebookPath);
const poshmarkHtml = await Promise.all(['top', 'boots'].map(async key =>
  // The C2 form shell omits names present in the saved Poshmark form replay.
  (await poshmarkTaskHtml(key))
    .replace('<input data-vv-name="title">', '<input data-vv-name="title" placeholder="What are you selling? (required)">')
    .replace('<textarea data-vv-name="description">', '<textarea data-vv-name="description" aria-label="form__text" placeholder="Describe it! (required)">')
    .replace('<input id="listing-price-modal-listing-price-input">', '<label>Listing Price<input id="listing-price-modal-listing-price-input" aria-label="Listing Price"></label>')
    .replace('<input id="listing-price-modal-original-price-input">', '<label id="listing-price-modal-original-price-label">Original Price<input id="listing-price-modal-original-price-input" aria-labelledby="listing-price-modal-original-price-label" placeholder="Optional"></label>')));
const photoPaths = [0, 1].map(index => {
  const output = join(home, `image-${index}.png`);
  copyFileSync(join(repo, 'tests/fixtures/pack-script/test-item.png'), output);
  return [output];
});
const facebookItems = JSON.parse(read(join(campaign, 'c6-evidence/items.json'))).map((item, index) => ({ ...item, photoPaths: photoPaths[index] }));
const poshmarkItems = JSON.parse(read(join(repo, 'tests/fixtures/taskrun/items.json'))).slice(0, 2).map(
  ({ key, photos, listingPrice, originalPrice, category, color, ...item }, index) => ({
    ...item, condition: 'Used - Good', category: (key === 'boots' ? ['Men', 'Shoes', 'Boots'] : category).join(' > '),
    color: color[0], price: String(listingPrice), originalPrice: String(originalPrice), photoPaths: photoPaths[index],
  }),
);
const poshmarkPath = join(home, 'poshmark.html');
writeFileSync(poshmarkPath, `<meta name="fc-tray-entry" content="${poshmarkEntry}">` + poshmarkHtml[0]);
const config = join(home, 'fixtures.json');
writeFileSync(config, JSON.stringify({
  [facebook]: { entryUrl: facebookEntry, html: facebookPath },
  [poshmark]: { entryUrl: poshmarkEntry, html: poshmarkPath },
}));
const authorDir = join(campaign, 'c2-evidence/offline-author-repair');
const source = read(join(authorDir, 'post.ts'));
const definition = JSON.parse(read(join(authorDir, 'post.json')));
definition.params.condition.aliases = { Good: 'Good' };
const solTask = { source, definition };

const reserver = createServer();
reserver.listen(0, '127.0.0.1');
await once(reserver, 'listening');
process.env.ANORHA_FC_PORT = String(reserver.address().port);
reserver.close();
await once(reserver, 'close');
process.env.ANORHA_FC_TOKEN = randomUUID();
const h = () => ({ load: read('/proc/loadavg').split(' ').slice(0, 3), pressure: read('/proc/pressure/io').trim().split('\n').map(line => line.split(' ').slice(0, 2).join(' ')) });
const began = performance.now();
const service = spawn(process.execPath, ['--import', 'tsx', 'scripts/serve-fc-learner.mts'], {
  cwd: repo, env: { ...process.env, ANORHA_FC_ROOT: fc, ANORHA_FC_FIXTURES: config },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  await Promise.race([once(service.stdout, 'data'), once(service, 'exit').then(([exit]) => { throw Error(`Compiler exited ${exit}`); })]);
  console.log(JSON.stringify({ serviceStartupMs: Math.round(performance.now() - began), host: h() }));
  for (const site of [facebook, poshmark].filter(site => !process.argv[2] || process.argv[2] === site)) {
    const items = site === facebook ? facebookItems : poshmarkItems;
    const start = performance.now();
    const hostBefore = h();
    const writerReceipts = [];
    let sol = 0;
    let probe = 0;
    let retainedTask;
    let repair;
    const ok = (body = {}) => ({ ok: true, status: 200, body });
    const result = await learnOnce({
      pack: site, capability: 'create_listing', createUrl: site === facebook ? facebookEntry : poshmarkEntry,
      certifyOnly: true, params: items[0], verifyParams: items[1], registry, homeDir: home, diskBytes: () => 3e9,
      modelProbe: async () => { probe++; },
      run: async input => {
        assert.equal(site, poshmark);
        assert.equal(input.commitBudget, 0);
        assert.ok(input.prove.repair.compilerReceipt, input.prove.repair.failure);
        assert.equal(input.prove.repair.compilerReceipt.failure, input.prove.repair.failure);
        repair = input.prove.repair;
        sol++;
        const runDir = join(home, 'recorded-sol');
        saveTaskDraft(runDir, solTask);
        writeFileSync(join(runDir, 'trace.jsonl'), '');
        return { runId: randomUUID(), runDir, status: 'verified' };
      },
      bridge: async call => {
        switch (call.pathname) {
          case '/agent/claiming/hold':
          case '/agent/claiming/release':
          case '/browser/job/end': return ok();
          case '/agent/session/status': return ok({ active: null });
          case '/agent/session/start':
            assert.equal(call.body.commitBudget, 0);
            assert.equal(call.body.prove.certify, true);
            return ok();
          case '/agent/session/end': return ok({ commits: writerReceipts.at(-1)?.commitClicks ?? 0 });
          case '/browser/job/start': assert.equal(call.body.requireOwnedTab, true); return ok({ jobId: 'fixture', workingTabId: 7 });
          case '/site/discover-listing': return ok({ beforeUrls: [], receipt: {} });
          case '/site/write-fields': {
            assert.equal(call.body.dryReplay, true);
            retainedTask = call.body.task;
            const index = call.body.params.title === items[0].title ? 0 : 1;
            const proof = await strictReplay(retainedTask, registry.packFor(site), call.body.params,
              site === facebook ? facebookHtml : poshmarkHtml[index], launch);
            const { task, dryReplay, submitted, commitReserved, helperMayHaveSubmitted } = proof.result;
            writerReceipts.push({ title: call.body.params.title, ok: proof.ok, error: proof.error, elapsedMs: proof.elapsedMs,
              commitClicks: proof.commitClicks, submitted, commitReserved, helperMayHaveSubmitted,
              boundary: dryReplay?.commit, task });
            return { ok: proof.ok, status: proof.ok ? 200 : 422, body: { ...proof.result, ok: proof.ok, error: proof.error } };
          }
          default: throw Error(`Unexpected bridge call ${call.pathname}`);
        }
      },
    }).catch(error => {
      console.error(JSON.stringify({ site, error: String(error), receipt: error.receipt, writerReceipts, repair }, null, 2));
      throw error;
    });
    const clock = { site, elapsedMs: Math.round(performance.now() - start), hostBefore, hostAfter: h(), sol, probe,
      status: result.status, proveSummary: JSON.parse(result.proveSummary) };
    console.log(JSON.stringify(clock));
    const output = join(import.meta.dirname, site);
    mkdirSync(output, { recursive: true });
    for (const [file, body] of Object.entries({ 'clock.json': clock, 'learn-receipt.json': result,
      'strict-judge.json': writerReceipts, 'sol-failure-context.json': repair ?? null, 'post.json': retainedTask.definition })) {
      writeFileSync(join(output, file), JSON.stringify(body, null, 2) + '\n');
    }
    writeFileSync(join(output, 'post.ts'), retainedTask.source);
    const fields = site === facebook ? 7 : 14;
    assert.equal(result.status, 'certified');
    assert.equal(result.prove.scriptAuthor, site === facebook ? 'fc' : 'sol');
    assert.deepEqual(writerReceipts.map(row => [row.ok, row.commitClicks, row.task.fields.filter(field => field.matches).length]),
      [[true, 0, fields], [true, 0, fields]]);
    assert.equal(sol, site === facebook ? 0 : 1);
  }
} finally {
  service.kill();
  if (service.exitCode === null && service.signalCode === null) await once(service, 'exit');
}
