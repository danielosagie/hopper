import { browse } from './support/f19-browse.mjs';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { benchmarkTarget, launch, playwrightBrowser } from '../server/browser-adapter.mjs';
import { cdpTarget } from '../server/cdp-target.mjs';
import { startServer } from '../server/index.mjs';
import { createClient } from '../sdk/index.mjs';
import { Actor } from '../src/act.mjs';
import { graphqlRead } from '../src/graphql-read.mjs';
import { infer, looksCommit } from '../src/infer.mjs';
import { getSearchUrl, readUrl } from '../src/navigation-guard.mjs';
import { onNode } from '../src/prove.mjs';
import { pause } from '../src/timing.mjs';
import { testExtension } from './support/extension.mjs';

const document = 'query ReadFixture { fixture { id } }';
const typed = 'synthetic.person@example.com';
const envelope = variables => JSON.stringify({ query: document, variables });
const requests = [
  ['/graphql?query=mutation%20Noop%20%7Bnoop%7D', 'GET'],
  ['/graphql/safe', 'POST', envelope({ id: 'lookup' })],
  ['/graphql/captured-value', 'POST', envelope({ nested: ['value=' + typed] })],
  ['/graphql/base64', 'POST', envelope({ nested: ['A'.repeat(100)] })],
];
const postForm = `<label>Email<input type="email"></label>
<script>
  const attempts = ${JSON.stringify(requests)};
  const send = ([url, method, body]) => fetch(url, {
    method, ...(body ? {body, headers: {'Content-Type': 'application/json', 'X-Fake-Profile': 'synthetic'}} : {})
  }).catch(() => {});
  send(attempts[0]);
  document.querySelector('input').addEventListener('input', () => attempts.slice(1).forEach(send));
  addEventListener('pagehide', () => {
    navigator.sendBeacon('/teardown/beacon', 'synthetic');
    fetch('/teardown/keepalive', {method:'POST', body:'synthetic', keepalive:true}).catch(() => {});
  });
</script>`;

async function origin(t, handler) {
  const arrivals = [];
  const server = createServer((req, res) => {
    arrivals.push({ url: req.url, method: req.method, purpose: req.headers['sec-purpose'],
      extra: req.headers['x-fake-profile'] });
    handler(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { url: 'http://127.0.0.1:' + server.address().port, arrivals, server };
}

test('GraphQL accepts a plain document and refuses URL metadata and persisted fields', () => {
  const input = { url: 'https://fixture.invalid/graphql', pageUrl: 'https://fixture.invalid/form',
    body: envelope({ id: 'legitimate argument' }), headers: { 'Content-Type': 'application/json' }, resource: 'Fetch' };
  assert.equal(graphqlRead(input).read, true);
  for (const key of ['query', 'variables', 'extensions', 'id', 'doc_id', 'documentId', 'persistedQuery', 'persisted-query-hash', 'sha256Hash']) {
    assert.equal(graphqlRead({ ...input, url: input.url + '?' + key + '=sample' }).read, false, key);
  }
  for (const body of [JSON.stringify({ query: document, extensions: { persistedQuery: { sha256Hash: 'abc' } } }),
    envelope({ nested: { persistedQuery: { version: 1 } } })]) {
    assert.equal(graphqlRead({ ...input, body }).read, false, body);
  }
});

test('teardown records denied requests when Chromium has already canceled their pauses', async () => {
  const events = new EventEmitter();
  const canceled = new Map([
    ['navigation', 'Invalid InterceptionId.'],
    ['closing', 'Target page, context or browser has been closed'],
  ]);
  const denied = [];
  const pauseRequest = id => events.emit('Fetch.requestPaused', {
    requestId: id, resourceType: 'XHR', frameId: 'test-frame',
    request: { url: 'http://127.0.0.1/' + id, method: 'POST', headers: {} },
  });
  const target = await cdpTarget({
    autoAttach() {}, children() {}, on: events.on.bind(events),
    async send(method, params) {
      if (method === 'Runtime.enable') events.emit('Runtime.executionContextCreated', {
        context: { id: 1, auxData: { isDefault: true, frameId: 'test-frame' } },
      });
      if (method === 'Runtime.evaluate') return {
        result: { value: params.expression === 'location.href === "about:blank"' ? true : { commitClicks: 0 } },
      };
      if (method === 'Page.navigate') pauseRequest('navigation');
      if (method === 'Fetch.failRequest') {
        denied.push(params.requestId);
        throw Error(canceled.get(params.requestId));
      }
      return {};
    },
  }, { close: async () => { pauseRequest('closing'); } });
  await target.close();
  const audit = await target.audit();
  assert.deepEqual(denied, ['navigation', 'closing']);
  assert.equal(audit.verified, true);
  assert.equal(audit.writesReleased, 0);
  assert.deepEqual(audit.requests.map(request => request.outcome), ['blocked', 'blocked']);
});

test('bootstrap and teardown classify requests and GraphQL rejects typed data', async t => {
  const reads = new EventEmitter();
  const site = await origin(t, (req, res) => {
    res.setHeader('Content-Type', req.url === '/form' ? 'text/html' : 'application/json');
    res.end(req.url === '/form' ? postForm : '{}');
    if (req.method === 'POST' && req.url === '/graphql/safe') reads.emit('safe-read');
  });
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  for (const kind of ['fill', 'navigation']) await t.test(kind, async () => {
    const before = site.arrivals.length;
    const target = await (kind === 'fill' ? browser.createTarget() : browser.createNavigationTarget());
    try {
      if (kind === 'fill') await target.navigate({ url: site.url + '/form', readRecipes: [
        { url: site.url + '/graphql/safe', operation: 'ReadFixture', query: document, variables: { id: 'lookup' } },
      ] });
      else {
        await target.startNavigation({});
        await target.readNavigation(site.url + '/form');
      }
      const field = (await target.snapshot(false)).nodes.find(node => node.tag === 'input');
      if (kind === 'fill') {
        const controls = infer(await target.snapshot(false), new Map());
        const actor = new Actor({ family: 'public' }, new Map(), async () => controls);
        actor.recordValue = target.recordValue;
        const readArrived = once(reads, 'safe-read', { signal: AbortSignal.timeout(30_000) });
        const [write] = await Promise.all([actor.execute(controls[0], 'email', typed, controls), readArrived]);
        assert.equal(write.verified, true);
      } else assert.ok(field);
    } finally { await target.close(); }
    const audit = await target.audit();
    assert.equal(audit.verified, true, JSON.stringify(audit));
    const rows = kind === 'fill' ? audit.requests.filter(row => row.teardown) : audit.teardownRequests;
    for (const path of ['beacon', 'keepalive']) assert.equal(rows.find(row => row.url.endsWith('/' + path))?.outcome, 'blocked', JSON.stringify({audit, arrivals: site.arrivals.slice(before)}));
    const released = site.arrivals.slice(before);
    assert.equal(released.some(row => row.url.includes('mutation') || row.url.startsWith('/teardown/')), false);
    if (kind === 'fill') {
      assert.equal(audit.requests.find(row => row.url.endsWith('/graphql') && row.method === 'GET')?.frozen, false);
      assert.equal(audit.requests.find(row => row.url.endsWith('/graphql') && row.method === 'GET')?.outcome, 'blocked');
      assert.deepEqual(released.filter(row => row.method === 'POST').map(row => row.url), ['/graphql/safe']);
      assert.equal(released.find(row => row.url === '/graphql/safe').extra, undefined);
      for (const path of ['/graphql/captured-value', '/graphql/base64']) {
        assert.equal(audit.requests.find(row => row.url.endsWith(path)).graphql.reason, 'GraphQL variables contain form data');
      }
    }
  });
});

const channelPage = `<!doctype html><body><label>Email <input type="email"></label>
<link rel="preconnect" href="__HINT__">
<link rel="dns-prefetch" href="__HINT__">
<script type="speculationrules">{"prerender":[{"source":"list","urls":["/prerender-target"],"eagerness":"immediate"}]}</script>
<script>
  const inspect = w => [typeof w.RTCPeerConnection, typeof w.WebSocket, typeof w.navigator.serviceWorker, typeof w.BroadcastChannel].join(',');
  document.body.dataset.top = inspect(window);
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  document.body.dataset.first = inspect(window.frames[0]);
  document.body.dataset.getter = inspect(frame.contentWindow);
  const hint = document.createElement('link');
  hint.rel = 'preconnect';
  hint.href = '__HINT__';
  document.head.append(hint);
  document.body.dataset.hint = hint.rel;
</script></body>`;
const unavailable = Array(4).fill('undefined').join(',');

test('fill, navigation and benchmark block channels in fresh iframe documents', async t => {
  const hints = await origin(t, (_req, res) => res.end());
  let hintConnections = 0;
  hints.server.on('connection', () => hintConnections++);
  const site = await origin(t, (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Link', '<' + hints.url + '>; rel=preconnect');
    res.end(channelPage.replaceAll('__HINT__', hints.url));
  });
  const browser = await playwrightBrowser();
  const corpus = await launch();
  t.after(() => Promise.all([browser.close(), corpus.close()]));
  const url = site.url + '/form';
  for (const kind of ['fill', 'navigation', 'benchmark']) await t.test(kind, async () => {
    const target = await (kind === 'fill' ? browser.createTarget() : kind === 'navigation' ?
      browser.createNavigationTarget() : benchmarkTarget(corpus, { url, family: 'public' }));
    try {
      if (kind === 'navigation') {
        await target.startNavigation({});
        await target.readNavigation(url);
      } else await target.navigate({ url });
      const body = (await target.snapshot(false)).nodes.find(node => node.tag === 'body');
      assert.equal(body.attrs['data-top'], unavailable);
      assert.equal(body.attrs['data-first'], unavailable);
      assert.equal(body.attrs['data-getter'], unavailable);
      assert.equal(body.attrs['data-hint'], '');
    } finally { await target.close(); }
  });
  assert.equal(site.arrivals.some(row => row.url === '/prerender-target'), false);
  assert.equal(hintConnections, 0);
});

test('the extension blocks prerender and shared drafts and counts teardown requests', async t => {
  const site = await origin(t, (req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/form') {
      res.setHeader('Speculation-Rules', '"/rules.json"');
      res.end(channelPage.replaceAll('__HINT__', 'http://127.0.0.1:1') + postForm + `<script>
        localStorage.setItem('draft', 'synthetic');
        localStorage.secondDraft = 'synthetic';
        sessionStorage.setItem('draft', 'synthetic');
        document.cookie = 'f9Draft=synthetic; path=/';
        location.hash = 'synthetic-local-history-marker';
      </script>`);
    } else res.end('<!doctype html><body>Blank</body>');
  });
  const directory = await mkdtemp(join(tmpdir(), 'fc-f9-browser-'));
  let server;
  let extension;
  t.after(async () => {
    await server?.close();
    await extension?.close();
    await rm(directory, { recursive: true, force: true });
  });
  server = await startServer({ directory, port: 0, maxSessions: 1, model: false, migrate: false });
  extension = await testExtension(server, { speculation: true });
  const other = extension.context.pages()[0];
  await browse(extension, true);
  await other.goto(site.url + '/control');
  await browse(extension, false);
  await other.evaluate(() => {
    localStorage.removeItem('draft');
    localStorage.removeItem('secondDraft');
    window.storageEvents = [];
    addEventListener('storage', event => window.storageEvents.push(event.key));
  });
  const client = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  const session = await client.session(site.url + '/form', { adapter: 'extension' });
  try {
    const page = extension.context.pages().find(page => page !== other && page.url().startsWith(site.url + '/form'));
    assert.ok(page);
    await page.bringToFront();
    const cdp = await extension.context.newCDPSession(page);
    const prerenders = [];
    cdp.on('Preload.prerenderStatusUpdated', event => prerenders.push(event));
    await cdp.send('Preload.enable');
    await page.evaluate(() => {
      const rule = document.createElement('script');
      rule.type = 'speculationrules';
      rule.text = JSON.stringify({ prerender: [{ source: 'list', urls: ['/prerender-dynamic'], eagerness: 'immediate' }] });
      document.head.appendChild(rule);
    });
    await pause(300);
    assert.equal(prerenders.some(event => ['Running', 'Ready', 'Success'].includes(event.status)), false, JSON.stringify(prerenders));
    assert.equal(site.arrivals.some(row => row.url === '/rules.json' || row.url === '/prerender-dynamic'), false,
      JSON.stringify({ prerenders, arrivals: site.arrivals }));
    const body = await page.locator('body').evaluate(el => ({ ...el.dataset }));
    assert.equal(body.top, unavailable);
    assert.equal(body.first, unavailable);
    assert.equal(body.getter, unavailable);
    const draft = await other.evaluate(() => [localStorage.getItem('draft'), localStorage.secondDraft ?? null,
      document.cookie, window.storageEvents]);
    assert.deepEqual(draft, [null, null, '', []]);
    assert.equal(new URL(page.url()).hash, '#synthetic-local-history-marker');
  } finally { await session.close(); }
  const { safety } = await client.runs.get(session.id);
  assert.equal(safety.verified, true, JSON.stringify(safety));
  for (const path of ['beacon', 'keepalive']) {
    assert.equal(safety.requests.find(row => row.teardown && row.url.endsWith('/' + path))?.outcome, 'blocked', JSON.stringify({ safety, arrivals: site.arrivals }));
  }
  assert.equal(site.arrivals.some(row => row.method !== 'GET' || row.purpose || /^\/(?:rules.json|prerender-target)/.test(row.url)), false);
});

test('commit labels are checked in an isolated world and recorded after a click', async t => {
  for (const label of ['Review and submit', 'Delete', 'Remove', 'Discard', 'Withdraw', 'List it', 'Done', 'Finish', 'Place order', 'Pay']) {
    assert.equal(looksCommit(label), true, label);
  }
  assert.equal(looksCommit('Submitted documents'), false);
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createTarget();
  try {
    const url = 'https://fixture.invalid/commit';
    await target.navigate({ url, html: `<h1>Submitted documents</h1><button type=button aria-label="Answer" role="checkbox">Answer</button>
      <button type=button id="record">Review and submit</button>` });
    const controls = infer(await target.snapshot(false), new Map());
    assert.equal(controls.some(control => control.label === 'Submitted documents'), false);
    const field = controls.find(control => control.kind === 'toggle');
    assert.ok(field && !field.commit);
    await onNode(field.node, function () {
      this.setAttribute('aria-label', 'Review and submit');
      Element.prototype.getAttribute = () => null;
      Element.prototype.matches = () => false;
    });
    const actor = new Actor({ family: 'public' }, new Map(), async () => controls);
    await assert.rejects(() => actor.execute(field, 'value', true, controls), /Commit or navigation refused at dispatch/);
    await onNode(controls.find(control => control.node.attrs.id === 'record').node, function () { this.click(); });
    const audit = await target.audit();
    assert.equal(audit.frames[0].clicks[0].targets[0].id, 'record');
    assert.equal(audit.commitClicks, 1);
    assert.equal(audit.verified, false);
  } finally { await target.close(); }
});

test('navigation refuses state-changing GET paths and cross-origin search actions', async t => {
  for (const action of ['unsubscribe', 'confirm', 'accept', 'withdraw', 'cancel', 'approve', 'follow', 'vote', 'like', 'delete', 'remove']) {
    assert.equal(readUrl('https://fixture.invalid/items/' + action + '/7'), undefined);
    assert.equal(readUrl('https://fixture.invalid/items?' + action + '=7'), undefined);
  }
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createNavigationTarget();
  try {
    const url = 'https://fixture.invalid/search';
    await target.startNavigation({ resolve: () => ({ html: `<form action="https://other.invalid/search">
      <input name="q" type="search"></form>` }) });
    await target.readNavigation(url);
    const node = (await target.snapshot(false)).nodes.find(node => node.tag === 'input');
    await assert.rejects(() => getSearchUrl(node, 'synthetic'), /Protected search destination/);
  } finally { await target.close(); }
});
