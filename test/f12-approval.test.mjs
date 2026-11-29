import { hopperEnv } from '../src/env.mjs';
import { browse } from './support/f19-browse.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { pause } from '../src/timing.mjs';
import { testExtension } from './support/extension.mjs';

const listing = { title: 'Fixture shirt', description: 'Synthetic listing', price: 35 };
const application = { first: 'Taylor', last: 'Fixture', email: 'applicant@example.test', website: 'https://example.test/' };
const publicUrl = 'https://fixture.invalid/engineer';
const otherLoopback = 'http://127.0.0.1:1/fixtures/approval/application';
const fakeForm = '<form><label>Email <input name=email type=email required></label><button type=submit>Submit application</button></form>';

async function compiler(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'fc-approval-'));
  let server, extension;
  t.after(async () => {
    try { await extension?.close(); }
    finally {
      await server?.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  server = await startServer({
    model: false, migrate: false, port: 0, directory, approvalFixtures: true,
    resolveEntry: url => [publicUrl, otherLoopback].includes(url) ? { html: fakeForm } : undefined,
    ...options,
  });
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  const client = createClient({ baseUrl: server.url, token });
  const authorization = { Authorization: 'Bearer ' + token };
  const approver = (await readFile(server.approverTokenPath, 'utf8')).trim();
  async function approve(proposalId) {
    const response = await fetch(server.url + '/v1/approvals', {
      method: 'POST', headers: { Authorization: 'Bearer ' + approver, 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId }),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.error.message), { status: response.status, code: result.error.code });
    return result;
  }
  const url = name => server.url + '/fixtures/approval/' + name;
  return { server, client, approve, url, authorization, token, async pair() { return extension = await testExtension(server); } };
}

const setup = new Map();
const ready = new WeakMap();
beforeEach(async t => {
  const { config, pair } = setup.get(t.name);
  const fixture = await compiler(t, config);
  if (pair) fixture.extension = await fixture.pair();
  ready.set(t, fixture);
});

function approvalTest(name, { timeout, config, pair }, run) {
  setup.set(name, { config, pair });
  test(name, { timeout }, t => run(ready.get(t)));
}

approvalTest('two-step listing and application proposals release exactly one proven POST per adapter',
  { timeout: 45000, pair: true }, async ({ server, client, approve, url, authorization, token, extension }) => {
  const evidence = [];
  const incomplete = await client.fill(url('listing'), { title: listing.title });
  assert.equal(incomplete.status, 'needs');
  assert.equal(incomplete.proposal, undefined);
  for (const adapter of ['playwright', 'extension']) {
    for (const [name, data, expected] of [
      ['listing', listing, [['title', listing.title], ['description', listing.description], ['price', '35'], ['sku', '']]],
      ['application', application, Object.entries(application)],
    ]) {
      const before = server.fixtures.writes().length;
      const proposalRun = name === 'listing' ? await client.fill(url(name), data, { adapter }) :
        await client.do(url(name), 'Fill this job application and stop before submit.', data, { adapter });
      assert.equal(proposalRun.status, 'passed', JSON.stringify(proposalRun.proof));
      assert.deepEqual(proposalRun.proof.map(row => row.step), name === 'listing' ? [1, 1, 2] : [1, 1, 2, 2]);
      assert.ok(proposalRun.proof.every(row => row.match));
      assert.equal(proposalRun.safety.approvedClicks, 0);
      assert.equal(proposalRun.safety.writesReleased, 0);
      assert.equal(server.fixtures.writes().length, before);
      const { proposal } = proposalRun;
      assert.equal(proposal.url, url(name));
      assert.equal(proposal.control.role, 'button');
      assert.equal(proposal.control.locator, '#fixture-commit');
      assert.ok(proposal.control.structuralKey.length > 0);
      for (const hash of [proposal.fingerprint, proposal.proofHash]) assert.match(hash, /^[a-f0-9]{64}$/);
      const image = await fetch(server.url + proposal.screenshot, { headers: authorization });
      assert.equal(image.status, 200);
      assert.equal(image.headers.get('content-type'), 'image/jpeg');
      await image.arrayBuffer();
      const approval = await approve(proposal.id);
      assert.equal(Date.parse(approval.expiresAt) - Date.parse(approval.issuedAt), approval.ttlMs);
      await assert.rejects(approve(proposal.id), { code: 'approval_exists' });
      assert.equal(server.fixtures.writes().length, before);
      const outcomes = await Promise.allSettled([client.commit(approval.token), client.commit(approval.token)]);
      const committed = outcomes.find(outcome => outcome.status === 'fulfilled')?.value;
      assert.equal(committed?.status, 'committed', JSON.stringify(outcomes));
      assert.equal(outcomes.find(outcome => outcome.status === 'rejected')?.reason.code, 'approval_used');
      assert.equal(committed.browser.approvedClicks, 1);
      assert.equal(committed.browser.approvedSubmits, 1);
      assert.equal(committed.browser.writesReleased, 0);
      assert.equal(committed.network.status, 204);
      const arrivals = server.fixtures.writes().slice(before);
      assert.deepEqual(arrivals, [{ method: 'POST', url: committed.network.url, fields: expected }]);
      const trace = await client.runs.get(proposalRun.runId);
      assert.deepEqual(trace.proposal, proposal);
      const events = trace.steps.filter(step => step.approval || step.commit);
      assert.deepEqual(events.map(step => step.phase), ['approval', 'commit', 'commit']);
      assert.equal(events[1].commit.status, 'committed');
      assert.equal(events[2].commit.error, 'approval_used');
      assert.ok(events.every(step => !JSON.stringify(step).includes(approval.token)));
      evidence.push({ adapter, name, proposal, dry: proposalRun.safety, proof: proposalRun.proof, events, arrivals });
    }
  }
  await browse(extension, true);
  const dashboard = await extension.context.newPage();
  await dashboard.addInitScript(value => sessionStorage.setItem('fc-dashboard-token', value), token);
  await dashboard.goto(server.url + '/#runs/' + evidence.at(-1).proposal.runId);
  await dashboard.getByRole('heading', { name: 'Commit proposal' }).waitFor();
  assert.equal(await dashboard.title(), 'Hopper');
  assert.equal(await dashboard.evaluate(() => sessionStorage.getItem('fc-dashboard-token')), null);
  assert.equal(await dashboard.getByText('approval_used', { exact: true }).count(), 1);
  assert.equal(await dashboard.getByText('committed', { exact: true }).count(), 1);
  if (hopperEnv('HOPPER_APPROVAL_EVIDENCE')) {
    const filename = hopperEnv('HOPPER_APPROVAL_EVIDENCE');
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, JSON.stringify({ chromium: extension.browser, evidence }, null, 2) + '\n');
  }
  await dashboard.close();
  await browse(extension, false);
});

approvalTest('commit refuses an expired or unknown token, a non-fixture host or port, and the old submit route',
  { timeout: 25000, config: { approvalTtlMs: 400 } }, async ({ server, client, approve, url, authorization }) => {
  await assert.rejects(approve('unknown'), { status: 404, code: 'proposal_not_found' });
  const dry = await client.fill(url('listing'), listing);
  const expired = await approve(dry.proposal.id);
  await pause(expired.ttlMs + 25);
  await assert.rejects(client.commit(expired.token), { status: 410, code: 'approval_expired' });
  assert.equal((await client.runs.get(dry.runId)).steps.at(-1).commit.error, 'approval_expired');
  await assert.rejects(client.commit('A'.repeat(43)), { status: 404, code: 'invalid_approval' });
  for (const page of [publicUrl, otherLoopback]) {
    const run = await client.fill(page, { email: application.email });
    assert.equal(run.proposal, undefined);
    assert.equal(run.proposalRefusal.code, 'commit_loopback_only');
    await assert.rejects(approve(run.runId), { status: 403, code: 'commit_loopback_only' });
    assert.ok((await client.runs.get(run.runId)).steps.every(step => !step.approval));
  }
  const route = await fetch(server.url + '/v1/submit', { method: 'POST', headers: authorization, body: '{' });
  assert.equal(route.status, 403);
  const direct = await fetch(url('listing') + '/publish', { method: 'POST', body: 'title=unapproved' });
  assert.equal(direct.status, 403);
  assert.deepEqual(server.fixtures.writes(), []);
});

const changeOnRequest = `document.addEventListener('fixture-mutation', ({detail}) => {
    const button = document.querySelector('#fixture-commit');
    if (detail === 'first') document.querySelector('[name=title]').value = 'Changed by a page script';
    if (detail === 'optional') document.querySelector('[name=sku]').value = 'EXTRA';
    if (detail === 'control') button.parentElement.prepend(button);
    if (detail === 'replace') button.replaceWith(button.cloneNode(true));
    if (detail === 'page') document.querySelector('h1').textContent = 'A different page';
  });`;
approvalTest('page script changes to a prior-stage field, an unasked field, the control or the page invalidate approval',
  { timeout: 30000, config: { approvalFixtures: { script: changeOnRequest } }, pair: true },
  async ({ server, client, approve, url, extension }) => {
  for (const [mutation, code] of [
    ['first', 'field_changed'], ['optional', 'field_changed'], ['control', 'control_moved'],
    ['replace', 'control_moved'], ['page', 'page_changed'],
  ]) {
    const dry = await client.fill(url('listing'), listing, { adapter: 'extension' });
    const approval = await approve(dry.proposal.id);
    const browser = extension.context.pages().find(page => page.url() === url('listing'));
    assert.ok(browser);
    await browser.evaluate(detail => document.dispatchEvent(new CustomEvent('fixture-mutation', { detail })), mutation);
    await assert.rejects(client.commit(approval.token), { status: 409, code });
    const trace = (await client.runs.get(dry.runId)).steps.at(-1).commit;
    assert.equal(trace.error, code);
    assert.equal(trace.browser.approvedClicks, 0);
    assert.deepEqual(server.fixtures.writes(), []);
  }
});

const changeOnClick = "document.querySelector('#fixture-commit').onclick = () => document.querySelector('[name=title]').value = 'Changed on click';";
approvalTest('a value changed by the approved click handler is refused before the write',
  { timeout: 15000, config: { approvalFixtures: { script: changeOnClick } } }, async ({ server, client, approve, url }) => {
  const dry = await client.fill(url('listing'), listing);
  const approval = await approve(dry.proposal.id);
  await assert.rejects(client.commit(approval.token), { status: 409, code: 'field_changed' });
  const trace = (await client.runs.get(dry.runId)).steps.at(-1).commit;
  assert.equal(trace.browser.approvedClicks, 1);
  assert.equal(trace.browser.approvedSubmits, 0);
  assert.deepEqual(server.fixtures.writes(), []);
});
