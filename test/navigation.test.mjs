import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';

async function localCompiler(context, options) {
  const directory = await mkdtemp(join(tmpdir(), 'form-compiler-navigation-'));
  let service;
  context.after(async () => {
    await service?.close();
    await rm(directory, { recursive: true, force: true });
  });
  service = await startServer({ directory, port: 0, maxSessions: 1, model: false, migrate: false, ...options });
  return {
    client: createClient({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() }),
    restart: async () => {
      await service.close();
      service = await startServer({ directory, port: 0, maxSessions: 1, model: false, migrate: false, ...options });
      return createClient({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() });
    },
  };
}

test('folds job rows and reuses a parameterized path for another company after restart', async t => {
  const home = 'https://jobs.lever.co/';
  const fresh = suffix => 'aabbccdd-abcd-abcd-abcd-' + suffix.toString().padStart(12, '0');
  const labels = ['Designer', 'Writer', 'Analyst', 'Counsel', 'Product Engineer', 'Support Engineer', 'Manager'];
  const application = '<h1>Product Engineer</h1><form method=post><label>First name <input name=firstName></label>' +
    '<label>Email <input type=email></label><button>Submit application</button></form>';
  const compiler = await localCompiler(t, {
    resolveEntry(raw) {
      const [, company, id, stage] = new URL(raw).pathname.split('/');
      if (!id) return { html: '<h1>' + company + '</h1><nav><a href="/help">Help</a></nav><main><ul>' +
        labels.map((label, index) => `<li><a href="/${company}/${fresh(index + (company === 'example' ? 10 : 30))}">${label}</a></li>`).join('') +
        '</ul></main>' };
      return { html: stage ? application : `<h1>Product Engineer</h1><a href="/${company}/${id}/apply">Apply for this job</a>` };
    },
  });
  const goal = 'Open the application for the first job whose title contains "Engineer".';
  const cold = await compiler.client.navigate(home + 'example', goal);
  assert.equal(cold.status, 'passed', cold.error);
  assert.equal(cold.path[0].action.label, 'Product Engineer');
  assert.deepEqual(cold.pages[0].view.lists[0].columns, ['title', 'link']);
  assert.equal(cold.pages[0].view.lists[0].count, labels.length);
  assert.equal(cold.pages[0].view.lists[0].rows.length, 5);
  assert.equal(cold.view.fieldCount, 2);
  assert.ok(cold.pages.every(page => page.tokens.view > 0 && page.load.start.loadavg));
  const client = await compiler.restart();
  const warm = await client.navigate(home + 'another', goal);
  assert.equal(warm.status, 'passed', warm.error);
  assert.deepEqual(warm.map, { matched: 2, steps: 2 });
  assert.equal(warm.modelCalls, 0);
  assert.equal(warm.pages[0].kind.id, cold.pages[0].kind.id);
  assert.match(warm.path[0].learnedAt, /\/example$/);
  assert.match(warm.view.url, /\/another\//);
  assert.equal((await client.siteMap()).edges.length, 2);
  assert.equal((await client.runs.get(warm.runId)).steps.length, 3);
});

test('only releases approved GET navigation and stops protected redirects', async t => {
  const requests = [];
  const pages = {
    '/': `<h1>Market</h1><form method=post action="/post"><input name=query type=search></form>
      <form action="/results"><input type=search name=q><button>Search</button></form>
      <script>fetch('/post',{method:'POST',body:'ignored'}).catch(()=>{});</script>`,
    '/results?q=linen+shirt': '<h1>Results</h1><ul><li><a href="/item/111">Linen shirt</a> <span>$14.99</span></li></ul>',
    '/item/111': '<h1>Linen shirt</h1><p class=price>US $14.99</p><a href="/buy">Buy now</a>',
    '/danger': '<h1>Protected links</h1><a href="/redirect">More information</a><a href="/account">Sign in</a>',
  };
  const site = createServer((req, res) => {
    requests.push([req.method, req.url]);
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/buy' }).end();
    } else {
      res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': 'text/html' }).end(pages[req.url] ?? '');
    }
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => site.close(resolve)));
  const base = 'http://127.0.0.1:' + site.address().port;
  const { client } = await localCompiler(t, {
    async ask(_prompt, schema) { return { bindings: { id: schema.properties.id.enum[1] } }; },
  });
  const search = await client.navigate(base, 'Search for "linen shirt", open the first listing and read the price.');
  assert.equal(search.status, 'passed', search.error);
  assert.equal(search.view.price, 'US $14.99');
  assert.equal(search.safety.writesReleased, 0);
  assert.ok(search.safety.blocked['request method'] > 0);
  const denied = await client.navigate(base + '/danger', 'Open the information page');
  assert.equal(denied.status, 'error');
  assert.match(denied.error, /Protected navigation destination/);
  assert.deepEqual(requests, ['/robots.txt', '/', '/results?q=linen+shirt', '/item/111', '/danger', '/redirect'].map(path => ['GET', path]));
  const protectedGoal = await client.navigate(base, 'Buy this shirt');
  assert.equal(protectedGoal.safety.documents.length, 0);
});

test('opens a tab with the network frozen and remembers the changed page kind', async t => {
  const url = 'https://fixture.invalid/docs';
  let calls = 0;
  const { client } = await localCompiler(t, {
    resolveEntry: () => ({ html: `<h1>Developer portal</h1><button role=tab onclick="
      document.querySelector('main').hidden=false;
      fetch('/save').catch(()=>{});
      fetch('/side-effect', {method:'POST'}).catch(()=>{});
    ">Reference</button><main hidden><h2>Socket reference</h2></main>` }),
    async ask(_input, schema) {
      calls++;
      return { bindings: { id: calls === 1 ? schema.properties.id.enum[1] : 0 } };
    },
  });
  const goal = 'Find the socket reference';
  const cold = await client.navigate(url, goal);
  assert.equal(cold.status, 'passed', cold.error);
  assert.equal(cold.modelCalls, 1);
  assert.ok(cold.safety.blocked['protected destination'] > 0);
  assert.ok(cold.safety.blocked['request method'] > 0);
  assert.notEqual(cold.pages[0].kind.id, cold.pages[1].kind.id);
  const replay = await client.navigate(url, goal);
  assert.equal(replay.status, 'passed', replay.error);
  assert.equal(replay.modelCalls, 0);
  assert.deepEqual(replay.map, { matched: 1, steps: 1 });
  assert.equal(calls, 1);
});
