import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { pause } from '../src/timing.mjs';

async function until(work, condition) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const response = await work();
    if (condition(response)) return response;
    await pause(60);
  }
  assert.fail('The expected task state did not appear');
}

async function jobSite(t) {
  const reads = {};
  const writes = [];
  const app = (title, question) => '<main><h1>' + title + '</h1><form method="post" action="/submit">' +
    '<label>First name <input name="firstName" autocomplete="given-name" required></label>' +
    '<label>Last name <input name="lastName" autocomplete="family-name"></label>' +
    '<label>Email <input type="email" name="email" required></label>' +
    '<label>Preferred pronouns <input name="pronouns" required></label>' +
    '<div><label id="gender-label">Gender</label><div id="gender" role="combobox" tabindex="0" ' +
    'aria-labelledby="gender-label" aria-controls="gender-options" aria-expanded="false">Select</div>' +
    '<div id="gender-options" role="listbox" hidden><div role="option">I do not want to answer</div>' +
    '<div role="option">Self describe</div></div></div>' +
    '<label>' + question + '<input name="preference"></label>' +
    '<button type="submit">Submit application</button></form></main>' +
    '<script>const picker=document.querySelector("#gender"), menu=document.querySelector("#gender-options");' +
    'picker.onclick=()=>{menu.hidden=!menu.hidden;picker.setAttribute("aria-expanded",String(!menu.hidden));};' +
    'menu.onclick=event=>{picker.textContent=event.target.textContent;menu.hidden=true;picker.setAttribute("aria-expanded","false");};</script>';
  const pages = {
    '/board': '<title>Jobs at Example</title><main><h1>Careers</h1>' +
      '<a href="/jobs/alpha">Software Engineer Alpha<span class="location">New York</span></a>' +
      '<details><summary>Engineering</summary><a href="/jobs/beta">Software Engineer Beta</a>' +
      '<a href="/jobs/other">Sales Associate</a></details></main>',
    '/jobs/alpha': app('Software Engineer Alpha', 'Exact alpha preference'),
    '/jobs/beta': app('Software Engineer Beta', 'Exact beta preference'),
    '/robots.txt': 'User-agent: *\nDisallow: /private',
  };
  const site = createServer((request, response) => {
    if (request.method !== 'GET') writes.push(request.url);
    reads[request.url] = (reads[request.url] ?? 0) + 1;
    response.writeHead(pages[request.url] ? 200 : 404, {
      'content-type': request.url === '/robots.txt' ? 'text/plain' : 'text/html',
    }).end(pages[request.url] ?? '');
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => new Promise(resolve => site.close(resolve)));
  return { base: 'http://127.0.0.1:' + site.address().port, reads, writes };
}
const input = base => ({ goal: 'Prepare engineering applications', profile: { first: 'Anorha', last: 'Test',
  email: 'anorha.test@example.com' }, sources: [base + '/board'], criteria: { titles: ['software engineer'] }, limit: 2 });

test('resumes a killed task and proves shared answers from captured pages with no new document loads', { timeout: 75000 }, async t => {
  const site = await jobSite(t);
  const dir = await mkdtemp(join(tmpdir(), 'fc-tasks-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function start(waitForKill) {
    const child = spawn(process.execPath, ['test/f20-child.mjs', dir, waitForKill], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exit = once(child, 'exit');
    t.after(async () => { child.kill('SIGTERM'); await exit; });
    const lines = createInterface({ input: child.stdout });
    const baseUrl = await Promise.race([once(lines, 'line').then(([line]) => line),
      exit.then(([code, signal]) => { throw Error('Service exited: ' + (code ?? signal)); })]);
    const token = (await readFile(join(dir, 'token'), 'utf8')).trim();
    return { child, exit, baseUrl, token, client: createClient({ baseUrl, token }) };
  }
  const first = await start('yes');
  const { id } = await first.client.tasks.start(input(site.base));
  await until(() => readFile(join(dir, 'paused'), 'utf8').catch(() => null), Boolean);
  const before = await until(() => first.client.tasks.get(id), task => task.progress.applicationsDone === 1);
  assert.equal(before.status, 'applying');
  assert.equal(before.progress.rolesFound, 3);
  assert.equal(before.boards[0].folds, 1);
  assert.equal(before.roles.find(role => role.title === 'Sales Associate').kept, false);
  assert.equal(site.reads['/jobs/other'], undefined);
  const alpha = before.applications.find(app => app.title.startsWith('Software Engineer Alpha'));
  assert.ok(alpha.commitControl);
  assert.ok(alpha.screenshot);
  assert.equal((await fetch(first.baseUrl + alpha.screenshot, { headers: { Authorization: 'Bearer ' + first.token } })).status, 200);
  first.child.kill('SIGKILL');
  assert.deepEqual(await first.exit, [null, 'SIGKILL']);

  const second = await start('no');
  const initial = await until(() => second.client.tasks.get(id), task => task.status === 'complete');
  assert.equal(initial.recoveries, 1);
  assert.equal(initial.progress.atBoundary, 2);
  assert.equal(initial.applications[0].runId, alpha.runId);
  assert.equal(initial.applications[1].safety.documents[0].replay, true);
  assert.equal(initial.applications[1].attempts.length, 1);
  const group = initial.answersNeeded.find(row => row.question === 'Preferred pronouns');
  assert.equal(group.occurrences.length, 2);
  const gender = initial.answersNeeded.find(row => row.question === 'Gender');
  assert.equal(gender.occurrences.length, 2);
  assert.deepEqual(gender.options, ['I do not want to answer', 'Self describe']);
  await assert.rejects(second.client.tasks.answer(id, { [gender.id]: 'Skip' }), { status: 400 });
  assert.equal((await second.client.tasks.answer(id, { [group.id]: 'they/them', [gender.id]: gender.options[0] })).status, 'refilling');
  const final = await until(() => second.client.tasks.get(id), task => task.status === 'complete');
  assert.equal(final.progress.refillsDone, 2);
  assert.ok(!final.answersNeeded.some(row => row.id === group.id));
  assert.equal(final.modelCalls, initial.modelCalls);
  for (const app of final.applications) {
    assert.equal(app.commit.code, 'commit_loopback_only');
    assert.equal(app.safety.documents[0].replay, true);
    const run = await second.client.runs.get(app.runId);
    const proof = run.proof.find(row => row.label === group.question);
    assert.equal(proof.asked, 'they/them');
    assert.equal(proof.onPage, proof.asked);
    assert.equal(proof.match, true);
    const choice = run.proof.find(row => row.label === gender.question);
    assert.equal(choice.onPage, gender.options[0]);
    assert.equal(choice.match, true);
    assert.equal(run.safety.submits, 0);
    assert.equal(run.safety.writesReleased, 0);
  }
  assert.deepEqual(site.reads, { '/robots.txt': 1, '/board': 1, '/jobs/alpha': 1, '/jobs/beta': 1 });
  assert.deepEqual(site.writes, []);
  assert.equal((await second.client.tasks.answer(id, { [group.id]: 'they/them' })).status, 'complete');
  const next = await second.client.tasks.start(input(site.base));
  const reused = await until(() => second.client.tasks.get(next.id), task => task.status === 'complete');
  assert.equal(reused.progress.atBoundary, 2);
  assert.ok(!reused.answersNeeded.some(row => [group.question, gender.question].includes(row.question)));
  for (const app of reused.applications) {
    const run = await second.client.runs.get(app.runId);
    assert.equal(run.proof.find(row => row.label === group.question).onPage, 'they/them');
    assert.equal(run.proof.find(row => row.label === gender.question).onPage, gender.options[0]);
    assert.equal(run.safety.submits, 0);
  }

  const other = input(site.base);
  other.profile.email = 'other-owner@example.com';
  const separate = await second.client.tasks.start(other);
  const isolated = await until(() => second.client.tasks.get(separate.id), task => task.status === 'complete');
  assert.ok(isolated.answersNeeded.some(row => row.question === group.question));
  assert.ok(isolated.answersNeeded.some(row => row.question === gender.question));
  assert.deepEqual(site.writes, []);
});

test('names wall and model limits and retries a denied board once', { timeout: 35000 }, async t => {
  const site = await jobSite(t);
  const dir = await mkdtemp(join(tmpdir(), 'fc-task-limits-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function open(key, options) {
    const server = await startServer({ directory: join(dir, key), port: 0, model: false, ...options });
    t.after(() => server.close());
    return createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  }
  const model = await open('model', { taskModelLimit: 0, ask: () => assert.fail('Called a model over the limit') });
  const { id } = await model.tasks.start({ ...input(site.base), sources: [site.base + '/private', site.base + '/board'] });
  const limited = await until(() => model.tasks.get(id), task => task.status === 'limited');
  assert.equal(limited.error.code, 'task_model_limit');
  assert.equal(limited.modelCalls, 0);
  assert.equal(limited.boards[0].attempts.length, 2);
  assert.equal(site.reads['/private'], undefined);

  const wall = await open('wall', { taskWallMs: 25, admitNavigation: () => pause(300) });
  const { id: wallId } = await wall.tasks.start(input(site.base));
  const expired = await until(() => wall.tasks.get(wallId), task => task.status === 'limited');
  assert.equal(expired.error.code, 'task_wall_time_limit');
  assert.ok(expired.passes[0].wallMs < 500);
});
