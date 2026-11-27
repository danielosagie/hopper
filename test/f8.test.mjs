import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import * as f from './support/f8.mjs';

async function compiler(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'form-compiler-f8-test-'));
  let service;
  t.after(async () => {
    await service?.close();
    await rm(directory, { recursive: true, force: true });
  });
  return async () => {
    await service?.close();
    service = await startServer({ directory, port: 0, maxSessions: 2, model: false, migrate: false,
      resolveEntry: f.resolveF8, ...options });
    const token = (await readFile(service.tokenPath, 'utf8')).trim();
    return createClient({ baseUrl: service.url, token });
  };
}

function columnMapper(prompt, schema) {
  const section = prompt.split('\nPAGE ROWS\n')[1].split('\nLIST TEMPLATES\n')[0];
  const labels = new Map(section.split('\n').filter(Boolean).map(line => {
    const [id, label] = line.split(' | ');
    return [label, Number(id)];
  }));
  return { bindings: Object.fromEntries(Object.keys(schema.properties).map((id, index) =>
    [id, labels.get(['condition', 'price', 'title'][index]) ?? labels.get('heading 1')])) };
}

test('extracts node proof, persists row selectors, and reads new values after restart', async t => {
  let calls = 0;
  const start = await compiler(t, {
    ask(prompt, schema) { calls++; return columnMapper(prompt, schema); },
  });
  let client = await start();
  await assert.rejects(client.extract({ url: f.facebookUrl, sessionId: 'extra' }, f.listingFields), { status: 400 });
  await assert.rejects(client.extract(f.facebookUrl, { type: 'object', required: [12] }), { status: 400 });
  const first = await client.extract(f.facebookUrl, f.listingFields);
  assert.equal(first.valid, true);
  assert.equal(first.modelCalls, 1);
  assert.deepEqual(first.data, { title: 'Linen button-down shirt', price: 45, condition: 'Used - Like New' });
  assert.equal(first.proof.find(row => row.path === '/price').text, '$45.00');
  assert.ok(first.proof.every(row => row.node.backendNodeId > 0 && row.node.frame));
  client = await start();
  const second = await client.extract(f.poshmarkUrl, f.listingFields);
  assert.equal(second.cache, 'hit');
  assert.equal(second.modelCalls, 0);
  assert.equal(second.valid, true);
  assert.deepEqual(second.data, { title: 'Studio headphones', price: 82, condition: 'Good' });
  const session = await client.session(f.facebookUrl);
  try {
    const result = await session.extract(f.listingFields);
    assert.equal(result.cache, 'hit');
    assert.deepEqual(result.data, first.data);
  } finally { await session.close(); }
  assert.equal(calls, 1);
  const readback = await client.do(f.listingUrl, f.listingGoal, f.listing, { schema: f.listingFields });
  assert.equal(readback.status, 'passed', readback.error);
  assert.deepEqual(readback.result.data, { title: f.listing.title, price: f.listing.price, condition: f.listing.condition });
  assert.deepEqual(readback.path.slice(-2).map(row => row.op), ['stop', 'extract']);
});

test('extracts all rows from a list template, including rows outside its compiled examples', async t => {
  const titles = ['Analyst', 'Writer', 'Designer', 'Engineer', 'Nurse', 'Teacher'];
  const links = titles.map((title, index) =>
    '<li><a href="/example/aabbccdd-abcd-abcd-abcd-' + String(index).padStart(12, '0') + '">' + title + '</a></li>');
  const start = await compiler(t, {
    resolveEntry: () => ({ html: '<h1>Open jobs</h1><main><ul>' + links.join('') + '</ul></main>' }),
    ask(prompt) {
      assert.match(prompt, /jobs lever\/:company\/:id/);
      assert.doesNotMatch(prompt, /Teacher/);
      return { bindings: { f1: 1, f2: 1, f3: 2 } };
    },
  });
  const client = await start();
  const result = await client.extract('https://jobs.lever.co/example', { type: 'array', items: {
    type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } }, required: ['title', 'url'],
  } });
  assert.equal(result.valid, true);
  assert.deepEqual(result.data.map(row => row.title), titles);
  assert.equal(result.proof.length, 12);
  assert.equal(result.proof.find(row => row.path === '/5/url').attribute, 'href');
});

test('reads a Greenhouse job title, location, and link from their own nodes', async t => {
  const url = 'https://job-boards.greenhouse.io/f8-fixture';
  const start = await compiler(t, {
    resolveEntry: () => ({ html: '<h1>Open jobs</h1><main><a href="/f8-fixture/jobs/123">' +
      '<p class="body--medium">Product Engineer<span>New</span></p><p class="body--metadata">Toronto</p></a></main>' }),
    ask(_prompt, schema) {
      return { bindings: Object.fromEntries(Object.entries(schema.properties).map(([field, option]) => [field, option.enum[1]])) };
    },
  });
  const result = await (await start()).extract(url, { type: 'array', items: { type: 'object', properties: {
    location: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' },
  }, required: ['location', 'title', 'url'] } });
  assert.equal(result.valid, true);
  assert.deepEqual(result.data, [{ title: 'Product Engineer', location: 'Toronto', url: url + '/jobs/123' }]);
  const sources = Object.fromEntries(result.proof.map(proof => [proof.path, proof]));
  assert.notEqual(sources['/0/title'].node.backendNodeId, sources['/0/location'].node.backendNodeId);
  assert.equal(sources['/0/url'].attributeValue, '/f8-fixture/jobs/123');
});

test('does a listing and a job application through declared steps, then records the stop', async t => {
  const start = await compiler(t);
  const client = await start();
  for (const [url, goal, data, boundary, count, fields] of [
    [f.listingUrl, f.listingGoal, f.listing, 'Publish', 2, 4],
    [f.applicationUrl, f.jobGoal, f.profile, 'Submit application', 1, 5],
  ]) {
    const run = await client.do(url, goal, data);
    assert.equal(run.status, 'passed', run.error);
    assert.equal(run.stop.label, boundary);
    assert.equal(run.proof.filter(row => row.match).length, fields);
    assert.equal(run.needs.length, 0);
    assert.equal(run.safety.writesReleased, 0);
    assert.equal(run.safety.commitClicks, 0);
    assert.equal(run.safety.continuations, count);
    assert.equal(run.safety.clicks.filter(click => click.continuation &&
      click.targets.some(target => target.labels.some(label => /^(Next|Continue)$/.test(label)))).length, count);
    assert.ok(run.path.filter(step => step.op === 'continue').every(step => step.verified && !step.proof.networkAttempts));
    const saved = await client.runs.get(run.runId);
    assert.equal(saved.kind, 'do');
    assert.deepEqual(saved.path, run.path);
    assert.equal(saved.steps.at(-1).phase, 'stop');
  }
  const incomplete = await client.do(f.listingUrl, f.listingGoal, { title: f.listing.title });
  assert.equal(incomplete.status, 'needs');
  assert.deepEqual(incomplete.needs, [{ step: 'item', field: 'Description' }]);
  assert.equal(incomplete.safety.continuations, 0);
});

test('rejects a continuation that attempts a write, a submit, or a commit-named control', async t => {
  const requests = [];
  const html = new Map([
    ['/write', { event: 'fetch("/api/listings", {method:"POST",body:"fake"}).catch(()=>{})', attrs: '' }],
    ['/native', { event: 'this.form.requestSubmit()', attrs: '' }],
    ['/named', { event: '', attrs: 'name="publish"' }],
    ['/default', { event: '', attrs: 'type="submit"' }],
  ]);
  const site = createServer((request, response) => {
    requests.push([request.method, request.url]);
    const part = html.get(request.url);
    if (!part) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <form method="post" action="/publish">
      <section id="draft" data-fc-step>
        <label>Title <input name="title" required></label>
        <button ${part.attrs} ${part.attrs.startsWith('type=') ? '' : 'type="button"'} data-fc-continue="review"
          onclick='document.querySelector("#draft").hidden=true;document.querySelector("#review").hidden=false;${part.event}'>Next</button>
      </section><section id="review" data-fc-step hidden><button type="submit">Publish</button></section></form>`);
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => site.close(resolve)));
  const start = await compiler(t);
  const client = await start();
  for (const path of html.keys()) {
    const run = await client.do('http://127.0.0.1:' + site.address().port + path, f.listingGoal, { title: f.listing.title });
    assert.equal(run.status, 'error', path);
    assert.equal(run.stop, undefined);
    assert.equal(run.safety.writesReleased, 0);
    assert.equal(run.path.at(-1).verified, false);
  }
  assert.deepEqual(requests, ['/robots.txt', ...html.keys()].map(url => ['GET', url]));
});

test('stops at an empty result and names the per-goal model cap when it is reached', async t => {
  let calls = 0;
  const start = await compiler(t, {
    resolveEntry(raw) {
      const index = /\/path(\d)$/.exec(raw)?.[1];
      if (index) return { html: '<h1>Directory</h1><a href="/path' + (+index + 1) + '">Directory section</a>' };
      return f.resolveF8(raw);
    },
    ask(_prompt, schema) { calls++; return { bindings: { id: schema.properties.id.enum[1] } }; },
  });
  const client = await start();
  const empty = await client.navigate(f.bikeZapUrl, 'Search for "bike" and open the first listing.');
  assert.match(empty.error, /Search returned no eligible listing/);
  assert.equal(empty.modelCalls, 0);
  assert.equal(empty.safety.documents.length, 2);
  const goal = 'Find the warranty form';
  const capped = await client.navigate('https://fixture.invalid/path1', goal);
  assert.equal(capped.modelCalls, 3);
  assert.equal(calls, 3);
  assert.match(capped.error, /maxGoalModelCalls is 3 for goal "Find the warranty form"/);
  assert.equal(capped.safety.documents.length, 4);
});
