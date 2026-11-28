import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '../../../anorha-tray-wt-compiler-20261124');
const load = (file: string) => import(pathToFileURL(join(repo, file)).href);
const { learnOnce } = await load('src/platforms/learn-once.ts');
const { saveTaskDraft } = await load('src/platforms/task-draft.ts');
const { fixture } = await load('tests/helpers/poshmark-browser-fixture.ts');
const site = 'poshmark_com';
const entryUrl = 'https://poshmark.com/create-listing';
const read = (file: string) => readFileSync(file, 'utf8');
const draft = {
  source: read(join(repo, 'tests/fixtures/prove/poshmark-post.ts')),
  definition: JSON.parse(read(join(repo, 'tests/fixtures/prove/poshmark-post.json'))),
};
const f = await fixture({ connect: true, noWriter: true });
const capture = join(f.home, 'poshmark.html');
const config = join(f.home, 'fixtures.json');
writeFileSync(capture, `<meta name="fc-tray-entry" content="${entryUrl}">` + read(join(repo, 'tests/fixtures/poshmark-replay.html')));
writeFileSync(config, JSON.stringify({ [site]: { entryUrl, html: capture } }));

const reserver = createServer();
reserver.listen(0, '127.0.0.1');
await once(reserver, 'listening');
process.env.ANORHA_FC_PORT = String(reserver.address().port);
reserver.close();
await once(reserver, 'close');
process.env.ANORHA_FC_TOKEN = randomUUID();
const h = () => ({ load: read('/proc/loadavg').split(' ').slice(0, 3), pressure: read('/proc/pressure/io').trim().split('\n').map(line => line.split(' ').slice(0, 2).join(' ')) });
const service = spawn(process.execPath, ['--import', 'tsx', 'scripts/serve-fc-learner.mts'], {
  cwd: repo, env: { ...process.env, ANORHA_FC_ROOT: process.env.ANORHA_FC_EVIDENCE_ROOT, ANORHA_FC_FIXTURES: config },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  await Promise.race([once(service.stdout, 'data'), once(service, 'exit').then(([exit]) => { throw Error(`Compiler exited ${exit}`); })]);
  const start = performance.now();
  const hostBefore = h();
  const writerReceipts = [];
  let probes = 0;
  const repairs = [];
  const result = await learnOnce({
    pack: site, capability: 'create_listing', createUrl: entryUrl, certifyOnly: true,
    params: f.first, verifyParams: f.second, registry: f.registry, homeDir: f.home, diskBytes: () => 3e9,
    modelProbe: async () => { probes++; },
    run: async options => {
      assert.equal(options.commitBudget, 0);
      assert.ok(options.prove.repair.compilerReceipt, options.prove.repair.failure);
      repairs.push(options.prove.repair);
      const runDir = join(f.home, 'fixture-sol');
      saveTaskDraft(runDir, draft);
      writeFileSync(join(runDir, 'trace.jsonl'), '');
      return { runDir, runId: randomUUID(), status: 'verified' };
    },
    bridge: async call => {
      // This fixture gives the test its only Chromium tab. The writer and session routes below use electron/main.ts.
      if (call.pathname === '/browser/job/start') {
        assert.equal(call.body.requireOwnedTab, true);
        return { ok: true, status: 200, body: { jobId: 'offline-poshmark', workingTabId: 7 } };
      }
      if (call.pathname === '/browser/job/end') return { ok: true, status: 200, body: {} };
      if (call.pathname === '/agent/session/start') assert.equal(call.body.commitBudget, 0);
      if (call.pathname !== '/site/write-fields') return f.bridge.bridge(call);
      assert.equal(call.body.dryReplay, true);
      const began = performance.now();
      const reply = await f.bridge.bridge(call);
      const { task, dryReplay, submitted, commitReserved, helperMayHaveSubmitted } = reply.body;
      const commitClicks = f.clicks.filter(name => name === 'List This Item').length;
      writerReceipts.push({ title: call.body.params.title, ok: reply.ok, error: reply.body.error, elapsedMs: Math.round(performance.now() - began),
        commitClicks, submitted, commitReserved, helperMayHaveSubmitted, task, boundary: dryReplay?.commit });
      return reply;
    },
  });
  const clock = { site, elapsedMs: Math.round(performance.now() - start), hostBefore, hostAfter: h(), probes,
    status: result.status, proveSummary: JSON.parse(result.proveSummary) };
  console.log(JSON.stringify(clock));
  assert.equal(result.prove.scriptAuthor, 'sol');
  assert.equal(result.prove.fc.live, 'skipped');
  assert.equal(f.rows.length, 0);
  assert.equal(repairs.length, 1);
  assert.equal(probes, 1);
  assert.equal(result.prove.certify.length, 2);
  for (const item of writerReceipts) {
    assert.equal(item.ok, true);
    assert.equal(item.commitClicks, 0);
    assert.equal(item.submitted, false);
    assert.equal(item.commitReserved, false);
    assert.equal(item.helperMayHaveSubmitted, false);
    assert.equal(item.boundary.name, 'List This Item');
    assert.equal(item.boundary.payment, 'none');
    assert.equal(item.task.fields.length, draft.definition.fields.length);
    assert.ok(item.task.fields.every(field => field.matches));
  }
  const output = join(import.meta.dirname, site);
  mkdirSync(output, { recursive: true });
  for (const [file, body] of Object.entries({ 'clock.json': clock, 'learn-receipt.json': result,
    'strict-judge.json': writerReceipts, 'sol-failure-context.json': repairs[0], 'post.json': draft.definition })) {
    writeFileSync(join(output, file), JSON.stringify(body, null, 2) + '\n');
  }
  writeFileSync(join(output, 'post.ts'), draft.source);
} catch (error) {
  console.error(error);
  if (error.receipt?.proveSummary) console.error(error.receipt.proveSummary);
  throw error;
} finally {
  service.kill();
  if (service.exitCode === null && service.signalCode === null) await once(service, 'exit');
  await f.close();
}
