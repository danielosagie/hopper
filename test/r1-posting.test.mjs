import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { captchaRequest, invisibleCaptchaFrame } from '../server/posting-browser.mjs';
import { test } from 'node:test';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { writePostings } from '../server/posting-allowlist.mjs';
import { createClient } from '../sdk/index.mjs';

const success = 'Thank you for applying!';
const data = { email: 'candidate@example.test' };
const declarations = '<label>Email <input name="email" type="email" required></label>';
const form = (name, extra = '', script = '') => `<main><h1>Application</h1>${extra}
<form method="post" action="/submit/${name}">${declarations}<button type="submit">Submit application</button></form></main>
<script>${script}</script>`;
const ajax = transport => `const form = document.querySelector('form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const approved = new FormData(form);
    fetch('/unrelated', {method:'POST',body:approved}).catch(() => {});
    navigator.sendBeacon('/unrelated', approved);
    setTimeout(() => fetch(form.action,{method:'POST',body:approved}).catch(() => {}), 0);
    ${transport}
  });`;
const fetchSubmit = `fetch(form.action,{method:'POST',body:approved}).then(response => {
      if (response.ok) document.querySelector('h1').textContent = '${success}';
    });`;
const xhrSubmit = `const xhr = new XMLHttpRequest();
    xhr.open('POST', form.action);
    xhr.onload = () => { if (xhr.status === 200) document.querySelector('h1').textContent = '${success}'; };
    xhr.send(approved);`;

const upload = (name, replace = '') => form(name, '', `
  const field = document.querySelector('[type=file]');
  field.addEventListener('change', () => {
    const input = field.files[0];
    document.querySelector('output').textContent = input.name;
    ${replace}
  });`).replace('method="post"', 'method="post" enctype="multipart/form-data"')
  .replace(declarations, declarations + '<label>Resume <input type="file" name="resume" required></label><output></output>');

async function harness(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-posting-'));
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'cert.pem');
  execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=posting.test',
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const writes = [];
  const reads = [];
  const pages = {
    native: form('native'),
    redirect: form('redirect'),
    replay: form('replay'),
    fetch: form('fetch', '', ajax(fetchSubmit)),
    xhr: form('xhr', '', ajax(xhrSubmit)),
    'promise-fetch': form('promise-fetch', '', ajax(`Promise.resolve().then(() => { ${fetchSubmit} });`)),
    upload: upload('upload'),
    'wrong-file': upload('wrong-file', `const data = new DataTransfer();
      data.items.add(new File(['y'.repeat(input.size)], input.name, {type: input.type, lastModified: input.lastModified}));
      field.files = data.files;`),
    wrong: form('wrong', '', ajax(`approved.set('email','wrong@example.test'); ${fetchSubmit}`)),
    unconfirmed: form('unconfirmed'),
    failed: form('failed'),
    old: form('old', '<p>Thank you for applying!</p>'),
    captcha: form('captcha', '<div data-captcha-challenge>Verify that you are human</div>'),
    'captcha-click': form('captcha-click', '<div data-captcha-challenge hidden>Verify that you are human</div>',
      `document.querySelector('button').addEventListener('click', () => {
        document.querySelector('[data-captcha-challenge]').hidden = false;
      });`),
    'field-change': form('field-change', '', `setTimeout(() => document.querySelector('input').value = 'changed@example.test', 2500)`),
    'page-change': form('page-change', '', `setTimeout(() => document.querySelector('h1').textContent = 'Changed', 2500)`),
    'control-change': form('control-change', '', `setTimeout(() => {
      const button = document.querySelector('button');
      button.replaceWith(button.cloneNode(true));
    }, 2500)`),
    foreign: form('foreign').replace('action="/submit/foreign"', 'action="https://other.test:TARGET_PORT/submit/foreign"'),
  };
  const site = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (request, response) => {
    const { url, method, headers } = request;
    if (method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      writes.push({ url, headers, body: Buffer.concat(chunks).toString() });
      const path = new URL(url, 'https://posting.test').pathname;
      if (path === '/submit/redirect' || path === '/submit/replay') {
        response.writeHead(path.endsWith('redirect') ? 303 : 307, { Location: '/confirmation' });
        return response.end();
      }
      if (path === '/submit/failed') response.statusCode = 500;
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      return response.end(path === '/submit/unconfirmed' ? '<main>We could not save your application.</main>' : '<h1>' + success + '</h1>');
    }
    reads.push(url);
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(url === '/confirmation' ? '<h1>' + success + '</h1>' : (pages[url.slice(1).split('?')[0]] ?? pages.native).replace('TARGET_PORT', String(site.address().port)));
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  let server;
  t.after(async () => {
    await server?.close();
    site.closeAllConnections();
    await new Promise(resolve => site.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = 'https://posting.test:' + site.address().port;
  const url = page => origin + '/' + page;
  const allow = (list = Object.keys(pages)) => writePostings(directory,
    list.map(entry => typeof entry === 'string' ? url(entry) : entry));
  await allow();
  server = await startServer({ directory, port: 0, maxSessions: 2, model: false, migrate: false,
    browser: () => playwrightBrowser({ args: ['--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1',
      '--ignore-certificate-errors'] }), admitNavigation: async () => {}, ...options });
  const [agent, credential] = await Promise.all([server.tokenPath, server.approverTokenPath]
    .map(async file => (await readFile(file, 'utf8')).trim()));
  const client = createClient({ baseUrl: server.url, token: agent });
  const request = (path, body, token = agent) => fetch(server.url + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
  });
  async function approve(run, token = credential) {
    const response = await request('/v1/approvals', { proposalId: run.proposal?.id ?? run.runId }, token);
    const result = await response.json();
    return { status: response.status, ...result };
  }
  const fill = (name, input = data) => client.fill(url(name), input);
  async function grant(name, data) {
    const run = await fill(name, data);
    assert.ok(run.proposal, JSON.stringify([run.proposalRefusal, run.proof]));
    const approval = await approve(run);
    assert.equal(approval.status, 201, JSON.stringify(approval));
    return { run, approval };
  }
  return { client, request, approve, fill, grant, allow, writes, reads, url, directory, agent, credential, origin, server };
}

test('an allowlisted native application produces a single write and a dashboard receipt', { timeout: 60000 }, async t => {
  const { client, request, approve, fill, writes, url, server, agent } = await harness(t);
  const run = await fill('native');
  assert.ok(run.proposal, JSON.stringify([run.proposalRefusal, run.proof]));
  assert.equal(run.proposal.mode, 'dry');
  assert.equal(run.safety.writesReleased, 0);
  assert.equal(writes.length, 0);
  assert.equal((await request('/v1/approvals', { proposalId: run.runId })).status, 403);
  assert.equal((await request('/v1/submit', {})).status, 403);
  const approval = await approve(run);
  assert.equal(approval.status, 201);
  const [first, second] = await Promise.allSettled([client.commit(approval.token), client.commit(approval.token)]);
  const result = [first, second].find(item => item.status === 'fulfilled')?.value;
  assert.ok(result, JSON.stringify([first, second]));
  assert.equal([first, second].find(item => item.status === 'rejected').reason.code, 'approval_used');
  assert.equal(result.status, 'submitted');
  assert.equal(result.proofHash, run.proposal.proofHash);
  assert.equal(result.approvalId, approval.approvalId);
  assert.equal(result.receipt.text, success);
  assert.equal(result.receipt.url, url('submit/native'));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].url, '/submit/native');
  assert.equal(writes[0].body, 'email=candidate%40example.test');
  assert.equal(writes[0].headers['x-hopper-commit'], undefined);
  const saved = await client.runs.get(run.runId);
  assert.equal(saved.status, 'submitted');
  const entry = saved.steps.find(step => step.commit?.status === 'submitted');
  assert.equal(entry.screenshot.url, result.receipt.screenshot);
  assert.ok(entry.commit.total.ms >= 0);
  assert.equal(entry.commit.requests[0].status, 200);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(token => sessionStorage.setItem('hopper-dashboard-token', token), agent);
  await page.goto(server.url + '/#runs/' + run.runId);
  await page.getByText(approval.approvalId, { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Confirmation', exact: true }).waitFor();
  await page.getByText(success, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Show screenshot' }).first().click();
  await page.locator('img.capture').first().waitFor();
});

test('fetch and XHR release only approved form data. A 303 can open a confirmation page once', { timeout: 60000 }, async t => {
  const { client, grant, approve, reads, writes, url } = await harness(t);
  for (const name of ['fetch', 'xhr', 'promise-fetch', 'redirect']) {
    let run, approval;
    if (name === 'promise-fetch') {
      run = await client.do(url(name), 'Fill this job application and stop before submit.', data);
      assert.ok(run.stop?.verified && run.proposal);
      approval = await approve(run);
      assert.equal(approval.status, 201);
    } else ({ approval, run } = await grant(name));
    const commit = await client.commit(approval.token).catch(async error => {
      const saved = await client.runs.get(run.runId);
      throw Error(name + ' ' + JSON.stringify({ error: error.code, writes, reads,
        commits: saved.steps.filter(step => step.commit).map(step => step.commit) }));
    });
    assert.equal(commit.status, 'submitted');
    assert.equal(commit.receipt.url, url(name === 'redirect' ? 'confirmation' : name));
    assert.equal(commit.requests.filter(request => request.kind === 'application').length, 1);
  }
  assert.deepEqual(writes.map(write => write.url), ['/submit/fetch', '/submit/xhr', '/submit/promise-fetch', '/submit/redirect']);
  assert.equal(reads.filter(url => url === '/confirmation').length, 1);
  assert.ok(writes.slice(0, 3).every(write => write.body.includes(data.email)));
  assert.equal(writes[3].body, 'email=candidate%40example.test');
});

test('allowlist is checked at proposal, approval and use', { timeout: 60000 }, async t => {
  const { client, grant, fill, allow, writes, url, directory, approve } = await harness(t);
  const granted = await grant('native');
  await allow(['fetch']);
  await assert.rejects(client.commit(granted.approval.token), { code: 'commit_url_not_allowlisted', status: 403 });
  assert.equal((await fill('native')).proposalRefusal.code, 'commit_url_not_allowlisted');
  const fetched = await fill('fetch');
  await allow([]);
  const refused = await approve(fetched);
  assert.equal(refused.error.code, 'commit_host_not_allowlisted');
  assert.equal((await fill('native')).proposalRefusal.code, 'commit_host_not_allowlisted');
  await allow(['native']);
  assert.equal((await client.fill(url('native?different=1'), data)).proposalRefusal.code, 'commit_url_not_allowlisted');
  await chmod(join(directory, 'approved-postings.json'), 0o644);
  assert.equal((await fill('native')).proposalRefusal.code, 'commit_allowlist_invalid');
  assert.equal(writes.length, 0);
});

test('interactive CAPTCHA stops at dry proof or at the approved click', { timeout: 60000 }, async t => {
  const { client, fill, grant, writes } = await harness(t);
  const dry = await fill('captcha');
  assert.equal(dry.status, 'finish_manually');
  assert.equal(dry.proposalRefusal.code, 'captcha_interactive');
  assert.equal(dry.proposal, undefined);
  const { approval, run } = await grant('captcha-click');
  await assert.rejects(client.commit(approval.token), { code: 'captcha_interactive' });
  const stored = await client.runs.get(run.runId);
  assert.equal(stored.status, 'finish_manually');
  assert.equal(stored.steps.find(step => step.commit).commit.error, 'captcha_interactive');
  assert.equal(writes.length, 0);
});

test('failed or unconfirmed submissions never retry or become submitted', { timeout: 60000 }, async t => {
  const { client, grant, writes, reads } = await harness(t);
  for (const name of ['unconfirmed', 'failed', 'replay', 'old']) {
    const { approval, run } = await grant(name);
    await assert.rejects(client.commit(approval.token), { code: 'commit_unconfirmed' });
    const stored = await client.runs.get(run.runId);
    assert.equal(stored.status, 'finish_manually');
    const step = stored.steps.find(step => step.commit);
    assert.equal(step.commit.receipt, undefined);
    assert.equal(step.commit.requests.length, 1);
    await assert.rejects(client.commit(approval.token), { code: 'approval_used' });
  }
  assert.deepEqual(writes.map(write => write.url), ['/submit/unconfirmed', '/submit/failed', '/submit/replay', '/submit/old']);
  assert.ok(!reads.includes('/confirmation'));
});

test('the retained control, fingerprint and field values must match the approved proof', { timeout: 60000 }, async t => {
  const { client, fill, grant, writes } = await harness(t);
  for (const [name, code] of [['field-change', 'field_changed'], ['page-change', 'page_changed'], ['control-change', 'control_moved']]) {
    const { approval } = await grant(name);
    await new Promise(resolve => setTimeout(resolve, 2600));
    await assert.rejects(client.commit(approval.token), { code });
  }
  assert.equal((await fill('foreign')).proposalRefusal.code, 'commit_endpoint_not_allowlisted');
  assert.equal((await fill('native', { email: data.email, notInForm: 'undeliverable' })).proposalRefusal.code, 'commit_proof_incomplete');
  const { approval } = await grant('wrong');
  await assert.rejects(client.commit(approval.token), { code: 'commit_body_mismatch' });
  assert.equal(writes.length, 0);
});


test('only a confirmed external endpoint declared by the form can receive the write', { timeout: 60000 }, async t => {
  const { client, grant, fill, allow, writes, url, origin } = await harness(t);
  const endpoint = origin.replace('posting.test', 'other.test') + '/submit/foreign';
  assert.equal((await fill('foreign')).proposalRefusal.code, 'commit_endpoint_not_allowlisted');
  const setting = { url: url('foreign'), submitEndpoint: endpoint };
  await allow([setting]);
  const granted = await grant('foreign');
  await allow(['foreign']);
  await assert.rejects(client.commit(granted.approval.token), { code: 'commit_endpoint_not_allowlisted' });
  assert.equal(writes.length, 0);
  await allow([setting]);
  const { approval } = await grant('foreign');
  const result = await client.commit(approval.token);
  assert.equal(result.receipt.url, endpoint);
  assert.equal(writes.length, 1);
  assert.match(writes[0].headers.host, /^other\.test:/);
});

test('the proposal proves and uploads only the staged file bytes', { timeout: 60000 }, async t => {
  const { client, grant, fill, writes, directory } = await harness(t);
  const folder = join(directory, 'approved-files');
  const name = 'Synthetic Resume.pdf';
  const path = join(folder, name);
  const bytes = 'fixture resume version one';
  await mkdir(folder, { mode: 0o700 });
  await writeFile(path, bytes, { mode: 0o600 });
  const input = { ...data, resume: name };
  await assert.rejects(fill('upload', { ...data, resume: 'missing.pdf' }), { code: 'commit_file_not_approved' });
  assert.equal((await fill('wrong-file', input)).proposalRefusal.code, 'commit_proof_incomplete');
  const { approval, run } = await grant('upload', input);
  assert.deepEqual(run.proposal.proof.files, [{ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }]);
  assert.equal(writes.length, 0);
  await writeFile(path, 'different bytes after approval');
  assert.equal((await client.commit(approval.token)).status, 'submitted');
  assert.equal(writes.length, 1);
  assert.ok(writes[0].body.includes('filename="' + name + '"'));
  assert.ok(writes[0].body.includes(bytes));
  assert.ok(!writes[0].body.includes('different bytes'));
});

test('expired approvals and records without a dry proposal release no requests', { timeout: 60000 }, async t => {
  const { client, grant, fill, approve, writes, directory } = await harness(t, { approvalTtlMs: 450 });
  const { approval } = await grant('native');
  await new Promise(resolve => setTimeout(resolve, 550));
  await assert.rejects(client.commit(approval.token), { code: 'approval_expired', status: 410 });
  const run = await fill('native');
  await client.runs.get(run.runId);
  const db = new DatabaseSync(join(directory, 'runs.sqlite'));
  try {
    const changed = db.prepare("UPDATE runs SET trace = json_remove(trace, '$.proposal.mode') WHERE id = ?").run(run.runId);
    assert.equal(changed.changes, 1);
  } finally { db.close(); }
  const refusal = await approve(run);
  assert.equal(refusal.error?.code, 'proposal_not_dry', JSON.stringify(refusal));
  assert.equal(writes.length, 0);
});

test('an offline document cannot create a posting approval', { timeout: 60000 }, async t => {
  const { fill, approve, writes } = await harness(t, { resolveEntry: () => ({ html: form('native') }) });
  const result = await fill('native');
  assert.equal(result.proposal, undefined);
  assert.equal(result.proposalRefusal.code, 'commit_form_unsupported');
  assert.equal((await approve(result)).status, 403);
  assert.equal(writes.length, 0);
});

test('allow-postings writes only after the operator types the exact count in a terminal', { timeout: 25000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-posting-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const urls = ['https://posting.test/one', 'https://posting.test/two?location=remote'];
  await writeFile(join(directory, 'input.json'), JSON.stringify(urls));
  const env = { ...process.env, HOPPER_HOME: directory };
  const cmd = 'node cli/hopper.mjs allow-postings "$HOPPER_HOME/input.json"';
  async function confirm(answer) {
    const child = spawn('script', ['-q', '-e', '-c', cmd, '/dev/null'], { env });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let output = '';
    let sent = false;
    child.stdout.on('data', chunk => {
      output += chunk;
      if (!sent && output.includes('Type the URL count')) {
        sent = true;
        child.stdin.write(answer + '\n');
      }
    });
    return { code: (await once(child, 'close'))[0], output };
  }
  const wrong = await confirm('1');
  assert.equal(wrong.code, 1, wrong.output);
  await assert.rejects(readFile(join(directory, 'approved-postings.json')), { code: 'ENOENT' });
  const right = await confirm('2');
  assert.equal(right.code, 0, right.output);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'approved-postings.json'), 'utf8')), urls);
});

test('token requests must use an exact invisible reCAPTCHA provider frame', () => {
  const reload = new URL('https://www.google.com/recaptcha/api2/reload?k=fixture');
  const anchor = 'https://www.google.com/recaptcha/api2/anchor?k=fixture';
  assert.equal(captchaRequest(reload), 'token');
  assert.equal(captchaRequest(new URL('https://www.google.com/recaptcha/api2/bframe')), 'challenge');
  assert.equal(captchaRequest(new URL('https://www.google.com.other.test/recaptcha/api2/reload')), undefined);
  assert.equal(invisibleCaptchaFrame(anchor + '&size=invisible', reload), true);
  assert.equal(invisibleCaptchaFrame(anchor, reload), false);
  assert.equal(invisibleCaptchaFrame(anchor.replace('fixture', 'other') + '&size=invisible', reload), false);
  assert.equal(invisibleCaptchaFrame('https://posting.test/fixture?size=invisible&k=fixture', reload), false);
});
