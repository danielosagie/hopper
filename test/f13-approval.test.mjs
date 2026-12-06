import { hopperEnv } from '../src/env.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { pause } from '../src/timing.mjs';
import { testExtension } from './support/extension.mjs';
import { readyFixture } from './support/ready-fixture.mjs';

const listing = { title: 'Fixture shirt', description: 'Synthetic listing', price: 35 };
const publicUrl = 'https://fixture.invalid/engineer';
const form = '<form><label>Email <input name=email type=email required></label><button type=submit>Submit application</button></form>';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function fillAfterRelease(fill) {
  const deadline = performance.now() + 15000;
  while (true) {
    try {
      return await fill();
    } catch (error) {
      if (error.code !== 'proposal_limit' || performance.now() >= deadline) throw error;
      await pause(50);
    }
  }
}

async function testServer(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'fc-f13-'));
  const config = { model: false, migrate: false, port: 0, directory, approvalFixtures: true,
    resolveEntry: () => ({ html: form }), admitNavigation: async () => ({ allowed: true }), ...options };
  let server, extension, restarted;
  t.after(async () => {
    try { await extension?.close(); }
    finally {
      try { await Promise.all([server?.close(), restarted?.close()]); }
      finally { await rm(directory, { recursive: true, force: true }); }
    }
  });
  server = await startServer(config);
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  const approver = (await readFile(server.approverTokenPath ?? server.tokenPath, 'utf8')).trim();
  const client = createClient({ baseUrl: server.url, token });
  const url = server.url + '/fixtures/approval/listing';
  const fill = (options, data = listing) => client.fill(url, data, options);
  const request = (path, { credential = token, method = 'GET', body } = {}) => fetch(server.url + path, {
    method, headers: { Authorization: 'Bearer ' + credential }, body: body && JSON.stringify(body),
  });
  const approval = (id, method = 'POST', credential = approver) =>
    request('/v1/approvals', { method, credential, body: { proposalId: id } });
  const approve = async id => {
    const response = await approval(id);
    assert.equal(response.status, 201);
    return response.json();
  };
  return { server, client, fill, token, approver, request, approval, approve, config,
    async pair() { return extension = await testExtension(server); },
    async restart() {
      await server.close();
      return restarted = await startServer(config);
    },
  };
}

const approvalTest = readyFixture(async (t, { config, pair, dashboard }) => {
  const fixture = await testServer(t, config);
  if (pair) fixture.extension = await fixture.pair();
  if (dashboard) {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    fixture.dashboard = browser;
  }
  return fixture;
});

test('approval requires a private credential distinct from API and pairing tokens', async t => {
  const { server, client, fill, token, approver, request, approval } = await testServer(t);
  const { proposal } = await fill();
  assert.equal((await approval(proposal.id, 'POST', token)).status, 403);
  const pairing = (await readFile(server.pairingTokenPath, 'utf8')).trim();
  assert.equal((await approval(proposal.id, 'POST', pairing)).status, 403);
  assert.equal((await approval(proposal.id, 'DELETE', token)).status, 403);
  assert.equal((await request('/v1/health', { credential: approver })).status, 401);
  assert.equal((await request('/v1/approvals')).status, 403);
  assert.equal((await request('/approver-token')).status, 404);
  assert.equal((await stat(server.approverTokenPath)).mode & 0o777, 0o600);
  assert.equal(new Set([token, pairing, approver]).size, 3);
  assert.equal(client.approve, undefined);
  assert.equal((await approval(proposal.id)).status, 201);
  assert.ok(!JSON.stringify(await client.runs.get(proposal.id)).includes(approver));
});

approvalTest('dashboard reviews all field values and the full page before it can commit', {
  timeout: 30000, dashboard: true, config: { approvalFixtures: {
    script: `document.querySelector('main').style.minHeight = '1200px';
      document.querySelector('#fixture-second').style.cssText = 'padding: 32px; font: 22px system-ui';
      for (const element of document.querySelectorAll('#fixture-second label, #fixture-commit')) {
        element.style.cssText = 'display: block; margin: 18px 0';
      }`,
  } },
}, async ({ server, fill, token, approver, dashboard: browser }) => {
  const { proposal } = await fill();
  const page = await browser.newPage({ viewport: { width: 1200, height: 1100 } });
  await page.addInitScript(value => sessionStorage.setItem('hopper-dashboard-token', value), token);
  await page.goto(server.url + '/#runs/' + proposal.id);
  const height = await page.evaluate(async ({ screenshot, token }) => {
    const response = await fetch(screenshot, { headers: { Authorization: 'Bearer ' + token } });
    const src = URL.createObjectURL(await response.blob());
    try {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalHeight;
    } finally { URL.revokeObjectURL(src); }
  }, { screenshot: proposal.screenshot, token });
  assert.equal(height, 1216);
  const view = page.getByRole('region', { name: 'Commit proposal' });
  await view.getByRole('heading', { name: 'Commit proposal' }).waitFor({ timeout: 4000 });
  const shot = view.getByRole('img', { name: 'Full-page screenshot' });
  await shot.waitFor({ timeout: 4000 });
  await page.waitForFunction(() => document.querySelector('img[alt="Full-page screenshot"]')?.complete);
  assert.equal(await shot.evaluate(image => image.naturalHeight), height);
  assert.deepEqual(proposal.proof.values.map(([key, , , value]) => [key, value]),
    [['title', listing.title], ['description', listing.description], ['price', '35'], ['sku', '']]);
  assert.equal(hash(proposal.proof), proposal.proofHash);
  assert.equal(hash(proposal.document.markup), proposal.fingerprint);
  assert.ok(await view.getByRole('row', { name: /Title.*Fixture shirt.*Fixture shirt/ }).isVisible());
  assert.ok(await view.getByRole('row', { name: /sku.*Not supplied.*Empty/i }).isVisible());
  assert.ok(await view.getByText(proposal.url, { exact: true }).isVisible());
  assert.ok(await view.getByText('Publish listing', { exact: true }).isVisible());
  const credential = view.getByLabel('Approver credential');
  const commit = view.getByRole('button', { name: 'Approve and commit' });
  const screenshot = hopperEnv('HOPPER_DASHBOARD_EVIDENCE');
  if (screenshot) {
    await mkdir(dirname(screenshot), { recursive: true });
    await view.screenshot({ path: screenshot });
  }
  await credential.fill(token);
  await commit.click();
  await view.getByText('Use the approver credential from the local approver-token file.').waitFor();
  assert.deepEqual(server.fixtures.writes(), []);
  await credential.fill(approver);
  await commit.click();
  await view.getByText('committed', { exact: true }).waitFor();
  assert.equal(server.fixtures.writes().length, 1);
  assert.ok(!JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage, document.cookie])).includes(approver));
  await page.reload();
  await page.getByText('committed', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Approver credential').count(), 0);
});

test('commit rejects changes to the persisted proof and document, including updated hashes', async t => {
  const { server, client, fill, approve, config } = await testServer(t);
  const db = new DatabaseSync(join(config.directory, 'runs.sqlite'));
  t.after(() => db.close());
  for (const [member, updateHash] of [['proof', false], ['document', false], ['proof', true], ['document', true]]) {
    const { proposal } = await fill();
    const approval = await approve(proposal.id);
    const trace = JSON.parse(db.prepare('SELECT trace FROM runs WHERE id = ?').get(proposal.id).trace);
    if (member === 'proof') {
      trace.proposal.proof ??= { rows: [], values: [['title', 'input', 'text', 'Fixture shirt', false]] };
      trace.proposal.proof.values[0][3] = 'Changed in the record';
      if (updateHash) trace.proposal.proofHash = hash(trace.proposal.proof);
    } else {
      trace.proposal.document ??= { markup: '<html></html>' };
      trace.proposal.document.markup += '<!-- changed in the record -->';
      if (updateHash) trace.proposal.fingerprint = hash(trace.proposal.document.markup);
    }
    db.prepare('UPDATE runs SET trace = ? WHERE id = ?').run(JSON.stringify(trace), proposal.id);
    await assert.rejects(client.commit(approval.token), { status: 409, code: 'page_changed' });
    assert.deepEqual(server.fixtures.writes(), []);
  }
});

approvalTest('approval lifetime ignores wall-clock jumps and restart invalidates an active token',
  { timeout: 90000, config: { approvalTtlMs: 2000 } }, async ({ client, fill, approve, restart }, t) => {
  const now = Date.now.bind(Date);
  const forward = await fill();
  const first = await approve(forward.proposal.id);
  const mocked = t.mock.method(Date, 'now', () => now() + 3600000);
  assert.equal((await client.commit(first.token)).status, 'committed');
  mocked.mock.restore();
  const backward = await fill();
  const second = await approve(backward.proposal.id);
  const behind = t.mock.method(Date, 'now', () => now() - 3600000);
  const pending = await fillAfterRelease(fill);
  await assert.rejects(client.commit(second.token), { status: 410, code: 'approval_expired' });
  behind.mock.restore();
  const third = await approve(pending.proposal.id);
  const restarted = await restart();
  const token = (await readFile(restarted.tokenPath, 'utf8')).trim();
  const api = createClient({ baseUrl: restarted.url, token });
  await assert.rejects(api.commit(third.token), { status: 410, code: 'approval_expired' });
  assert.deepEqual(restarted.fixtures.writes(), []);
});

test('public dry fill and do return the commit refusal without a proposal or approval record', async t => {
  const { client, approval } = await testServer(t);
  const data = { email: 'applicant@example.test' };
  for (const run of [await client.fill(publicUrl, data),
    await client.do(publicUrl, 'Fill this form and stop before submit.', data)]) {
    assert.equal(run.proposal, undefined);
    assert.equal(run.proposalRefusal?.code, 'commit_loopback_only');
    assert.match(run.proposalRefusal.message, /127\.0\.0\.1/);
    assert.equal((await approval(run.runId)).status, 403);
    assert.ok((await client.runs.get(run.runId)).steps.every(step => !step.approval));
  }
});

approvalTest('held and in-progress proposals reserve one slot, and rejection or expiry frees it', {
  timeout: 40000, pair: true, config: { approvalTtlMs: 1200, proposalHoldMs: 4000 },
}, async ({ server, client, fill, approve, approval }) => {
  const simultaneous = await Promise.allSettled([fill(), fill()]);
  const accepted = simultaneous.find(result => result.status === 'fulfilled');
  assert.ok(accepted?.value.proposal);
  assert.equal(simultaneous.find(result => result.status === 'rejected')?.reason.code, 'proposal_limit');
  assert.equal((await approval(accepted.value.proposal.id, 'DELETE')).status, 204);
  const held = await fill({ adapter: 'extension' });
  await assert.rejects(fill(), { status: 429, code: 'proposal_limit' });
  const ordinary = await Promise.all([
    client.fill(publicUrl, { email: 'applicant@example.test' }, { adapter: 'extension' }),
    client.fill(publicUrl, { email: 'applicant@example.test' }),
  ]);
  assert.ok(ordinary.every(run => run.proof.some(field => field.match)));
  assert.equal((await approval(held.proposal.id, 'DELETE')).status, 204);
  assert.ok((await client.runs.get(held.runId)).steps.some(step => step.approval?.status === 'rejected'));
  const fillExtension = () => fill({ adapter: 'extension' });
  const next = await fillExtension();
  const approved = await approve(next.proposal.id);
  const unapproved = await fillAfterRelease(fillExtension);
  assert.ok(unapproved.proposal);
  assert.ok((await fillAfterRelease(fillExtension)).proposal);
  assert.equal((await approval(unapproved.proposal.id)).status, 410);
  await assert.rejects(client.commit(approved.token), { status: 410, code: 'approval_expired' });
  assert.deepEqual(server.fixtures.writes(), []);
});

approvalTest('document-start fixture re-proof uses captured methods and element getters', {
  timeout: 30000, pair: true, config: { approvalFixtures: { script: `
    document.addEventListener('replace-builtins', () => {
      Object.defineProperty(HTMLFormElement.prototype, 'elements', { get() { throw Error('page elements'); } });
      Object.defineProperty(HTMLInputElement.prototype, 'value', { get() { throw Error('page value'); } });
      Array.from = () => { throw Error('page Array.from'); };
      for (const name of ['filter', 'map', 'some', 'every', 'indexOf', 'push', 'unshift']) {
        Array.prototype[name] = () => { throw Error('page ' + name); };
      }
    });
  ` } },
}, async ({ server, client, fill, approve, extension }) => {
  const run = await fill({ adapter: 'extension' });
  assert.ok(run.proposal);
  const approval = await approve(run.proposal.id);
  const page = extension.context.pages().find(page => page.url() === run.url);
  await page.evaluate(() => { document.dispatchEvent(new Event('replace-builtins')); });
  const committed = await client.commit(approval.token);
  assert.equal(committed.status, 'committed');
  assert.equal(committed.browser.approvedClicks, 1);
  assert.equal(committed.browser.approvedSubmits, 1);
  assert.equal(server.fixtures.writes().length, 1);
});

test('submit route variants are forbidden before host, auth and body checks', async t => {
  const { server } = await testServer(t);
  const paths = ['/v1/submit', '/v1/submit/', '/V1/submit', '/v1//submit'];
  const responses = await Promise.all(paths.map(path => new Promise((resolve, reject) => {
    const request = httpRequest(server.url + path, { method: 'POST',
      headers: { Host: 'wrong', Authorization: 'Bearer invalid' } }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve([path, response.statusCode, JSON.parse(Buffer.concat(chunks)).error.code]);
      } catch (error) { reject(error); }
    });
    request.on('error', reject);
    request.end('{');
  })));
  assert.deepEqual(responses, paths.map(path => [path, 403, 'submit_disabled']));
});
