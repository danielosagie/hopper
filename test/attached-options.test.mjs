import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { attachedOptionFetcher } from '../server/attached-options.mjs';

test('attached picker reads are bounded, credential-free and audited', async t => {
  const arrivals = [];
  const site = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/robots.txt') {
      response.end('User-agent: *\nDisallow: /options/private\n');
      return;
    }
    arrivals.push({ pathname, method: request.method, cookie: request.headers.cookie, auth: request.headers.authorization });
    if (pathname === '/options/redirect') {
      response.writeHead(302, { Location: '/options/size' });
      response.end();
    } else if (pathname === '/options/html') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<p>Unrelated page</p>');
    } else {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('["W30","W32"]');
    }
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { site.close(resolve); site.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + site.address().port;
  const fetchOption = attachedOptionFetcher();
  const audit = [];
  const signal = new AbortController().signal;
  const get = url => fetchOption(origin + '/listings/create', url, { signal, record: row => audit.push(row) });
  const size = await get(origin + '/options/size?category=clothing');
  assert.deepEqual(JSON.parse(size.body), ['W30', 'W32']);
  assert.equal(await get(origin + '/options/private'), undefined);
  assert.equal(await get(origin + '/options/save'), undefined);
  assert.equal(await get(origin + '/options/size?sessionId=secret'), undefined);
  assert.equal(await get(origin.replace('127.0.0.1', 'localhost') + '/options/size'), undefined);
  assert.equal(await get(origin + '/options/redirect'), undefined);
  assert.equal(await get(origin + '/options/html'), undefined);
  assert.deepEqual(arrivals.map(row => row.pathname), ['/options/size', '/options/redirect', '/options/html']);
  assert.ok(arrivals.every(row => row.method === 'GET' && !row.cookie && !row.auth));
  assert.deepEqual(audit.map(row => [row.outcome, row.status]), [
    ['released', 200], ['blocked', undefined], ['released', 302], ['released', 200],
  ]);
  assert.ok(audit.every(row => row.optionRead && !row.url.includes('?')));
});
