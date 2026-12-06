import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createClient, createHopper } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { clock, swapReady } from '../src/timing.mjs';
import { testExtension } from './support/extension.mjs';
import { offline, resolveOffline } from './support/offline.mjs';

const adapters = ['playwright', 'extension'];
const form = `<form action="/submit"><label>Email<input type="email" required></label>
<label>Resume<input type="file" required></label><span id="file-selection"></span><button>Submit</button></form>
<script>
  fetch('/bootstrap-write', { method: 'POST' }).catch(() => {});
  document.querySelector('[type=email]').oninput = () => {
    document.forms[0].requestSubmit();
    fetch('/submit', { method: 'POST' }).catch(() => {});
  };
  document.querySelector('[type=file]').onchange = event => {
    document.querySelector('#file-selection').textContent = event.target.files[0].name;
    const body = new FormData();
    body.append('resume', event.target.files[0]);
    fetch('/upload', { method: 'POST', body }).catch(() => {});
  };
</script>`;

const viewOf = ({ timings, ...view }) => view;

test('the two browser adapters compile and prove the same forms and block writes', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-adapter-test-'));
  const arrivals = [];
  const origin = createServer((req, res) => {
    arrivals.push({ method: req.method, url: req.url });
    res.setHeader('Content-Type', 'text/html');
    res.end(form);
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  let server;
  let extension;
  t.after(async () => {
    await server?.close();
    await extension?.close();
    await new Promise(resolve => origin.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const dateUrl = 'https://fixture.invalid/jqueryui';
  const dateEntry = { id: 'custom-jqueryui', family: 'custom', url: dateUrl, fixture: 'jqueryui',
    html: await readFile(new URL('../fixtures/jqueryui-offline.html', import.meta.url), 'utf8') };
  server = await startServer({ directory, port: 0, maxSessions: 2, model: false,
    resolveEntry: url => url === dateUrl ? dateEntry : resolveOffline(url), migrate: false });
  const options = { baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() };
  const fc = createClient(options);
  const api = createHopper(options);
  await assert.rejects(() => fc.session(offline[0].url, { adapter: 'extension' }), { status: 503, code: 'extension_unpaired' });
  await assert.rejects(() => fc.session(offline[0].url, { adapter: 'invalid' }), { status: 400 });
  extension = await testExtension(server);
  const otherTab = extension.context.pages()[0];
  const blocked = await api.interact('snapshot', {
    url: `http://127.0.0.1:${origin.address().port}/create/draft`, adapter: 'extension',
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error.message, /permitted read-only page URL/);
  assert.deepEqual(arrivals, []);
  const report = { mode: 'headless full Chromium, persistent test profile', browser: extension.browser, parity: [], fence: [] };

  await t.test('compares the initial and final views, fingerprint, and field proof', async () => {
    const entries = [...offline, { url: dateUrl, entry: dateEntry, data: { date: '2026-12-08' }, expected: 1 }];
    for (const [index, fixture] of entries.entries()) {
      const row = { fixture: fixture.entry.fixture };
      for (const adapter of index % 2 ? adapters.toReversed() : adapters) {
        await swapReady();
        const stop = clock();
        const result = await fc.fill(fixture.url, fixture.data, { adapter });
        const wall = stop();
        const run = await fc.runs.get(result.runId);
        const missingPhotoUi = row.fixture === 'facebook';
        assert.equal(run.status, missingPhotoUi ? 'partial' : 'passed', JSON.stringify({ adapter, fixture: row.fixture, proof: run.proof, failure: run.failure }));
        assert.equal(run.safety.verified, true);
        assert.equal(result.proof.filter(field => field.match).length, fixture.expected - Number(missingPhotoUi));
        row[adapter] = { id: run.id, first: viewOf(run.steps[0].view), last: viewOf(run.steps.at(-1).view),
          fingerprint: run.fingerprint, proof: result.proof, wall, timings: result.timings,
          actMs: +(result.timings.actionAndProof.ms - result.timings.proof.ms).toFixed(2) };
      }
      for (const key of ['first', 'last', 'fingerprint', 'proof']) assert.deepEqual(row.extension[key], row.playwright[key], row.fixture + ' ' + key);
      report.parity.push(row);
    }
  });

  await t.test('blocks a submit and a synthetic file upload before they reach a real HTTP server', async () => {
    const url = `http://127.0.0.1:${origin.address().port}/form`;
    for (const adapter of adapters) {
      const before = arrivals.length;
      const session = await fc.session(url, { adapter });
      try {
        if (adapter === 'extension') await assert.rejects(() => fc.session(url, { adapter }), { status: 429, code: 'extension_busy' });
        const field = kind => session.initialView.json.find(field => field.kind === kind).id;
        const commit = session.initialView.json.find(field => field.commit);
        const { receipts } = await session.act([
          { op: 'fill', id: field('text'), value: 'fake@example.com' },
          { op: 'upload', id: field('file'), key: 'resume', value: 'anorha-test.pdf' },
          { op: 'fill', id: commit.id, value: 'Do not dispatch' },
        ]);
        assert.equal(receipts[0].verified, true);
        assert.equal(receipts[1].verified, true);
        assert.match(receipts[2].error, /available field/);
      } finally {
        await session.close();
      }
      const { safety } = await fc.runs.get(session.id);
      assert.equal(safety.verified, true, JSON.stringify(safety));
      assert.equal(safety.submits, 0);
      assert.equal(safety.blockedFormSubmits, 1);
      assert.equal(safety.writesReleased, 0);
      const posts = safety.requests.filter(row => row.method === 'POST');
      for (const path of ['/bootstrap-write', '/submit', '/upload']) {
        const row = posts.find(post => post.url.endsWith(path));
        assert.equal(row?.outcome, 'blocked', JSON.stringify({ adapter, path, requests: safety.requests }));
        assert.equal(row.frozen, path !== '/bootstrap-write');
      }
      assert.deepEqual(arrivals.slice(before).filter(row => row.method !== 'GET'), []);
      assert.equal(arrivals.slice(before).filter(row => row.url === '/form').length, 1);
      report.fence.push({ adapter, runId: session.id, safety, arrivals: arrivals.slice(before) });
    }
    assert.equal(otherTab.url(), 'about:blank');
    assert.equal(otherTab.isClosed(), false);
  });

  if (hopperEnv('HOPPER_EXTENSION_EVIDENCE')) {
    const path = hopperEnv('HOPPER_EXTENSION_EVIDENCE');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(report, null, 2) + '\n');
  }
});
