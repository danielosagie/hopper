import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { graphqlRead } from '../src/graphql-read.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';

const query = { operationName: 'ReadForm', query: 'query ReadForm { form { id } }' };
const cases = {
  query,
  mutation: { operationName: 'WriteForm', query: 'mutation WriteForm { submit }' },
  mixed: [query, { operationName: 'WriteForm', query: 'mutation WriteForm { submit }' }],
  hidden: { ...query, query: query.query + '\nmutation Hidden { submit }' },
  subscription: { operationName: 'ObserveForm', query: 'subscription ObserveForm { form { id } }' },
  ordinary: { form: 'text' },
  redirect: query,
  upload: query,
};
const attempt = Object.fromEntries(Object.entries(cases).map(([name, envelope]) => [name, JSON.stringify(envelope)]));

test('the fill and navigation fences forward only same-origin parsed GraphQL queries', async t => {
  assert.equal(graphqlRead({ url: 'https://elsewhere.example/graphql', pageUrl: 'https://own.example/form',
    body: JSON.stringify(query), headers: { 'Content-Type': 'application/json' }, resource: 'fetch' }).reason, 'cross-origin GraphQL endpoint');
  const posts = [];
  const origin = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://' + req.headers.host);
    if (req.method === 'POST') {
      assert.equal(req.headers['content-type'], 'application/json');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = Buffer.concat(chunks).toString('utf8');
      posts.push({ path: url.pathname, payload });
      if (url.pathname === '/graphql/redirect') {
        res.writeHead(307, { Location: '/graphql/redirected' });
        return res.end();
      }
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: { form: { id: 'synthetic' } } }));
    }
    if (url.pathname === '/ready.js') {
      await new Promise(resolve => setTimeout(resolve, 150));
      res.setHeader('Content-Type', 'text/javascript');
      return res.end('');
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<main><form><label>Email<input type="email"></label></form></main>
      <script>
      const send = (path, body, contentType = 'application/json') =>
        fetch(path, { method: 'POST', headers: {'Content-Type': contentType}, body }).catch(() => {});
      const attempts = ${JSON.stringify(attempt)};
      Promise.all([
        ...Object.entries(attempts).map(([path, body]) => send(path === 'upload' ? '/upload' : '/graphql/' + path, body)),
        send('/graphql/duplicate', '{"query":"mutation Hidden { submit }","query":"query ReadForm { form { id } }"}'),
        send('/graphql/non-json', 'name=Example', 'application/x-www-form-urlencoded'),
        send('http://localhost:${origin.address().port}/graphql/cross-origin', attempts.query),
      ]).then(() => { document.body.dataset.done = 'true' });
      </script><script src="/ready.js"></script>`);
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => origin.close(resolve)));
  const pageUrl = 'http://127.0.0.1:' + origin.address().port + '/form';
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  for (const adapter of ['fill', 'navigation']) {
    const target = await (adapter === 'fill' ? browser.createTarget() : browser.createNavigationTarget());
    try {
      if (adapter === 'fill') await target.navigate({ url: pageUrl });
      else {
        await target.startNavigation({});
        await target.readNavigation(pageUrl);
      }
      const audit = await (adapter === 'fill' ? target.audit() : target.navigationAudit());
      const decisions = audit.graphqlRequests ?? audit.requests.filter(row => row.method === 'POST')
        .map(row => ({ url: row.url, outcome: row.outcome, ...row.graphql }));
      assert.equal(audit.verified, true, JSON.stringify(audit));
      assert.equal(audit.writesReleased, 0);
      const lookup = name => decisions.find(row => new URL(row.url).pathname.endsWith('/' + name));
      assert.equal(lookup('query')?.outcome, 'allowed', JSON.stringify(decisions));
      assert.deepEqual(lookup('query').operationNames, ['ReadForm']);
      for (const name of ['mutation', 'mixed', 'hidden', 'subscription', 'ordinary', 'non-json', 'upload']) {
        assert.equal(lookup(name)?.outcome, 'blocked', JSON.stringify({ adapter, name, decisions }));
      }
      assert.deepEqual(lookup('mixed').operationNames, ['ReadForm', 'WriteForm']);
      assert.deepEqual(lookup('hidden').operationNames, ['ReadForm', 'Hidden']);
      assert.deepEqual(lookup('subscription').operationNames, ['ObserveForm']);
      const released = posts.splice(0);
      assert.deepEqual(released.map(row => row.path).sort(), ['/graphql/duplicate', '/graphql/query', '/graphql/redirect']);
      assert.equal(released.find(row => row.path === '/graphql/duplicate').payload, JSON.stringify({ query: query.query }));
    } finally {
      await target.close();
    }
  }
});
