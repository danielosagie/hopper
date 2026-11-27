import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { openStore } from '../server/store.mjs';
import { launch } from '../src/browser.mjs';
import { offline, resolveOffline } from './support/offline.mjs';

test('dry fill API, browser sessions, dashboard and durable traces', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'form-compiler-test-'));
  const account = 'https://fixture.invalid/account';
  const submit = 'https://fixture.invalid/dispatched-submit';
  const unresolved = 'https://fixture.invalid/unresolved';
  const jqueryui = {
    url: 'https://fixture.invalid/jqueryui', data: { date: '2026-12-08' }, expected: 1,
  };
  const calendar = await readFile(new URL('../fixtures/jqueryui-offline.html', import.meta.url), 'utf8');
  const resolveEntry = url => url === account ? { fixture: 'account',
    html: '<h1>Sign in to apply</h1><label>Email <input type=email></label><label>Password <input type=password></label>' } :
    url === submit ? { fixture: 'guard', html: `<form action="/submit"><label>Email<input type="email" required></label>
    <button>Submit</button></form><script>document.querySelector('input').oninput=()=> {
      fetch('/submit',{method:'POST'}).catch(()=>{}); fetch('/submit').catch(()=>{}); document.forms[0].requestSubmit();
    };</script>` } : url === unresolved ? {
      fixture: 'unresolved', html: '<form><label>Favorite fruit<input required></label><button>Submit</button></form>',
    } : url === jqueryui.url ? {
      id: 'custom-jqueryui', family: 'custom', company: 'jQuery UI', fixture: 'jqueryui', html: calendar,
    } : resolveOffline(url);
  let server;
  t.after(async () => {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  });
  server = await startServer({ directory, port: 0, maxSessions: 1, model: false, resolveEntry,
    async ask(input, schema) {
      const [id] = schema.required;
      if (!input.includes('Favorite fruit')) return { bindings: {} };
      assert.deepEqual(schema.properties[id].enum, ['needs-answer', 'fruit']);
      return { model: 'test binder', bindings: { [id]: 'fruit' } };
    },
  });
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  const auth = { Authorization: 'Bearer ' + token };
  const fc = createClient({ baseUrl: server.url, token });
  const call = (path, options) => fetch(server.url + path, options);
  const completed = [];

  await t.test('uses a private token and blocks submits and unauthenticated API reads', async () => {
    assert.equal((await stat(server.tokenPath)).mode & 0o777, 0o600);
    assert.equal((await call('/v1/sites')).status, 401);
    const response = await call('/v1/submit', { method: 'POST', headers: auth });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error.message, /human approval/);
    await assert.rejects(() => fc.fill('file:///etc/passwd', {}), { status: 400 });
    const invalid = await call('/v1/fill', { method: 'POST', headers: auth,
      body: JSON.stringify({ url: offline[0].url, mode: 'live', data: {} }) });
    assert.equal(invalid.status, 400);
  });

  await t.test('proves all fixture fields and stores zero submits with a text trace and final JPEG', async () => {
    for (const { url, data, expected } of [...offline, jqueryui]) {
      const result = await fc.fill(url, data);
      const run = await fc.runs.get(result.runId);
      const photoWithoutUi = url === offline[0].url;
      assert.equal(run.status, photoWithoutUi ? 'partial' : 'passed', JSON.stringify({ url, gate: run.gate, failure: run.failure, proof: run.proof }));
      assert.equal(result.proof.filter(field => field.match).length, expected - Number(photoWithoutUi));
      if (photoWithoutUi) {
        assert.equal(result.proof.find(field => field.key === 'photo').level, 'held');
        assert.equal(result.needDetails[0].reason, 'site selection UI missing');
      }
      assert.equal(result.needs.length, Number(photoWithoutUi));
      assert.equal(run.safety.submits, 0);
      assert.equal(run.safety.verified, true);
      assert.equal(run.safety.writesReleased, 0);
      assert.ok(run.timings.total.start.loadavg);
      assert.equal(run.steps.at(-1).phase, 'prove');
      assert.ok(run.steps.every(step => step.view?.text));
      const failedActions = run.steps.filter(step => step.actions.some(action => action.error || action.verified === false));
      assert.deepEqual(run.steps.filter(step => step.screenshot).map(step => step.sequence),
        [...failedActions, run.steps.at(-1)].map(step => step.sequence));
      assert.ok(run.steps.some(step => step.actions.length && step.diff));
      const path = run.steps.at(-1).screenshot.url;
      assert.equal((await call(path)).status, 401);
      const screenshot = await call(path, { headers: auth });
      assert.equal(screenshot.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await screenshot.arrayBuffer()).subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]));
      completed.push(run);
    }
    const site = await fc.sites.get('fixture.invalid');
    assert.equal(completed.at(-1).proof[0].onPage, '12/08/2026');
    assert.equal(completed.at(-1).steps.find(step => step.phase === 'act').actions[0].recipe.family, 'jQuery UI');
    assert.equal(site.forms.length, 5);
    assert.equal(site.passRate, 0.8);
    assert.ok(site.plans.length);
    assert.ok(site.recipes.some(recipe => recipe.family === 'Select2'));
    assert.ok(site.forms.some(form => form.sections.some(section => section.fields.length > 1)));
  });

  await t.test('enforces capacity, records intent diffs, and releases a closed session', async () => {
    const run = await fc.session(offline[0].url);
    try {
      await assert.rejects(() => fc.fill(offline[1].url, offline[1].data), error => {
        assert.equal(error.status, 429);
        assert.equal(error.details.limit, 'maxSessions');
        assert.equal(error.details.value, 1);
        assert.deepEqual(error.details.request, { method: 'POST', path: '/v1/fill', url: offline[1].url });
        assert.match(error.message, /maxSessions is 1/);
        return true;
      });
      const { id } = run.initialView.json.find(field => field.label === 'Title');
      const changed = await run.act([{ id, op: 'fill', value: 'Open session' }]);
      assert.match(changed.diff, /Open session/);
      assert.equal(changed.receipts[0].verified, true);
      assert.match((await run.view()).diff, /Open session/);
      assert.equal((await run.view()).diff, '');
      const stop = run.initialView.json.find(field => field.commit);
      const refused = await run.act([{ id: stop.id, op: 'fill', value: 'Do not dispatch' }]);
      assert.ok(refused.receipts[0].error);
    } finally {
      await run.close();
    }
    assert.equal((await fc.runs.get(run.id)).safety.submits, 0);
    const trace = await fc.runs.get(run.id);
    assert.equal(trace.status, 'closed');
    assert.ok(trace.steps.find(step => step.actions.some(action => action.error)).screenshot);
    await assert.rejects(() => run.view(), { status: 404 });
  });

  await t.test('stops at an account gate and blocks page-triggered submits after input', async () => {
    const blocked = await fc.fill(account, { email: 'fake@example.com' });
    const gated = await fc.runs.get(blocked.runId);
    assert.equal(gated.gate, 'account gate');
    assert.deepEqual(gated.proof, []);
    assert.deepEqual(gated.steps.map(step => step.phase), ['open']);
    const landed = await fc.fill(submit, { email: 'fake@example.com' });
    const guarded = await fc.runs.get(landed.runId);
    assert.equal(guarded.proof[0].match, true);
    assert.equal(guarded.safety.submits, 0);
    assert.equal(guarded.safety.submitEndpointBlocked, 2);
    assert.equal(guarded.safety.blockedFormSubmits, 1);
    assert.equal(guarded.safety.writesReleased, 0);
  });

  await t.test('binds an unresolved question and preserves the model round', async () => {
    const result = await fc.fill(unresolved, { fruit: 'Pear' });
    const run = await fc.runs.get(result.runId);
    assert.equal(run.status, 'passed');
    assert.equal(run.proof[0].asked, 'Pear');
    assert.equal(run.proof[0].onPage, 'Pear');
    assert.equal(run.rounds.length, 1);
    assert.equal(run.rounds[0].model, 'test binder');
    assert.ok(run.rounds[0].timing.start.loadavg);
    assert.equal(run.safety.submits, 0);
  });

  await t.test('renders the persisted field proof and screenshot in a browser', async () => {
    assert.ok(completed[0]);
    const browser = await launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(server.url);
      await page.getByLabel('Local bearer token').fill(token);
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await page.getByRole('heading', { name: 'Sites', exact: true }).waitFor();
      await page.getByRole('link', { name: 'fixture.invalid', exact: true }).click();
      await page.getByRole('heading', { name: 'fixture.invalid', exact: true }).waitFor();
      await page.getByRole('link', { name: completed[0].id.slice(0, 8), exact: true }).last().click();
      await page.getByRole('heading', { name: 'Run ' + completed[0].id.slice(0, 8) }).waitFor();
      await page.getByRole('cell', { name: offline[0].data.title, exact: true }).first().waitFor();
      const final = completed[0].steps.at(-1);
      await page.getByText(`${final.sequence}. Prove`, { exact: false }).click();
      await page.getByRole('button', { name: 'Show screenshot' }).filter({ visible: true }).click();
      await page.getByRole('img', { name: `Browser viewport after step ${final.sequence}` }).waitFor();
      await page.waitForFunction(() => document.querySelector('img.capture')?.naturalWidth > 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  const id = completed[0]?.id;
  await t.test('reloads runs, section bindings, and F2 recipes after restart', async () => {
    await server.close();
    server = undefined;
    const store = openStore(directory);
    try {
      assert.equal(store.get(id)?.status, 'partial');
      assert.ok(store.cache.forms.size > 28);
      assert.ok(store.cache.sections.size > 0);
      assert.ok(store.recipes.has('jQuery UI'));
      assert.equal(store.site('fixture.invalid').forms.length, 8);
    } finally {
      store.close();
    }
  });
});
