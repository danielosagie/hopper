import assert from 'node:assert/strict';
import { once } from 'node:events';
import { realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { frameCodec, nonce, protocol, reconnectDelay, sign, verify } from '../extension/pairing.js';
import { extensionBrowser } from '../server/extension-adapter.mjs';
import { pause } from '../src/timing.mjs';
import { launchExtension } from './support/extension.mjs';

const timeout = { timeout: 30000 };

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const connections = new Set();
  server.on('connection', socket => {
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    for (const socket of connections) socket.destroy();
  }));
  return { server, port: server.address().port };
}

test('pairing rejects a listener without the secret and authenticates each frame', timeout, async t => {
  const { server, port } = await listen(t);
  const pairing = nonce();
  const wss = new WebSocketServer({ server });
  t.after(() => { for (const ws of wss.clients) ws.terminate(); wss.close(); });
  const received = [];
  wss.on('connection', (socket, request) => {
    received.push(request.headers['sec-websocket-protocol']);
    socket.on('message', frame => {
      received.push(frame.toString());
      socket.send(JSON.stringify({ method: 'challenge', service: nonce(), proof: nonce(), fixtureRoot: '/fixtures' }));
      socket.send(JSON.stringify({ id: 1, op: 'open' }));
    });
  });
  const extension = await launchExtension();
  t.after(extension.close);
  assert.match(await extension.pair(port, pairing), /Could not authenticate/);
  assert.equal(received[0], protocol);
  assert.equal(JSON.parse(received[1]).method, 'hello');
  assert.ok(received.every(value => !value.includes(pairing)));
  assert.deepEqual(await extension.worker.evaluate(() => chrome.storage.local.get('ownedTab')), {});

  assert.deepEqual(Array.from({ length: 7 }, (_, attempt) => reconnectDelay(attempt)),
    [1000, 2000, 4000, 8000, 16000, 30000, undefined]);
  const args = [nonce(), nonce(), '/fixtures'];
  const service = frameCodec(pairing, ...args, 'service');
  const bridge = frameCodec(pairing, ...args, 'extension');
  const frame = await new Promise((resolve, reject) => service.send({ op: 'open' }, resolve, reject));
  assert.deepEqual(await new Promise((resolve, reject) => bridge.receive(frame, resolve, reject)), { op: 'open' });
  const tampered = JSON.parse(await new Promise((resolve, reject) => service.send({ op: 'close' }, resolve, reject)));
  tampered.body = JSON.stringify({ op: 'open' });
  await assert.rejects(() => new Promise((resolve, reject) => bridge.receive(JSON.stringify(tampered), resolve, reject)), /Invalid paired frame/);
});

test('service refuses a replayed extension proof on a new challenge', timeout, async t => {
  const { server, port } = await listen(t);
  const pairing = nonce();
  const adapter = extensionBrowser(server, pairing);
  t.after(adapter.close);
  const client = nonce();
  const connect = () => new WebSocket('ws://127.0.0.1:' + port + '/v1/extension', protocol,
    { origin: 'chrome-extension://' + 'a'.repeat(32) });
  async function challenge(socket) {
    await once(socket, 'open');
    const response = once(socket, 'message');
    socket.send(JSON.stringify({ method: 'hello', client }));
    return JSON.parse((await response)[0]);
  }
  const a = connect();
  const first = await challenge(a);
  assert.ok(await verify(pairing, first.proof, 'service', client, first.service, first.fixtureRoot));
  const proof = await sign(pairing, 'extension', client, first.service, first.fixtureRoot);
  const closed = once(a, 'close');
  a.close();
  await closed;
  const b = connect();
  const second = await challenge(b);
  assert.notEqual(first.service, second.service);
  const rejected = once(b, 'close');
  b.send(JSON.stringify({ method: 'authenticate', proof }));
  assert.equal((await rejected)[0], 1008);
  await assert.rejects(() => adapter.createTarget(), { code: 'extension_unpaired' });
});

test('the worker owns interception and refuses a file path outside the paired fixtures', timeout, async t => {
  const arrivals = [];
  const { server, port } = await listen(t, (req, res) => {
    arrivals.push(req.url);
    res.setHeader('Content-Type', 'text/html');
    res.end(`<input type=file><script>fetch('/blocked-write', {method:'POST',body:'synthetic'}).catch(() => {});</script>`);
  });
  const pairing = nonce();
  const fixtureRoot = await realpath(new URL('../fixtures', import.meta.url));
  const wss = new WebSocketServer({ server });
  t.after(() => { for (const ws of wss.clients) ws.terminate(); wss.close(); });
  let send;
  let id = 0;
  const pending = new Map();
  const call = (op, method, params) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    send({ id, op, method, params });
  });
  let releaseWrite;
  const blockedWrite = new Promise(resolve => { releaseWrite = resolve; });
  wss.on('connection', socket => {
    const service = nonce();
    socket.once('message', async bytes => {
      const { client } = JSON.parse(bytes);
      const args = [client, service, fixtureRoot];
      const proof = await sign(pairing, 'service', ...args);
      socket.once('message', async bytes => {
        const { proof } = JSON.parse(bytes);
        if (!await verify(pairing, proof, 'extension', ...args)) return socket.terminate();
        const codec = frameCodec(pairing, ...args, 'service');
        send = message => codec.send(message, frame => socket.send(frame), () => socket.terminate());
        socket.on('message', frame => codec.receive(frame, message => {
          if (message.id !== undefined) {
            const command = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) command?.reject(Error(message.error));
            else command?.resolve(message.result);
          } else if (message.method === 'Fetch.requestPaused') {
            const { requestId, request } = message.params;
            const decision = call('cdp', 'Fetch.continueRequest', { requestId });
            if (request.url.endsWith('/blocked-write')) releaseWrite(decision);
            else decision.catch(() => {});
          }
        }, () => socket.terminate()));
        send({ method: 'ready' });
      });
      socket.send(JSON.stringify({ method: 'challenge', service, fixtureRoot, proof }));
    });
  });
  const extension = await launchExtension({ speculation: true });
  t.after(extension.close);
  assert.equal(await extension.pair(port, pairing), 'Paired.');
  await call('open');
  await call('cdp', 'Page.navigate', { url: 'http://127.0.0.1:' + port + '/form' });
  assert.deepEqual(await blockedWrite, { blocked: true });
  assert.equal(arrivals.includes('/blocked-write'), false);
  await assert.rejects(() => call('cdp', 'DOM.setFileInputFiles', { files: [fixtureRoot + '/../synthetic.txt'] }), /Select a synthetic fixture/);
  await assert.rejects(() => call('cdp', 'Fetch.disable'), /Unsupported debugger command/);
  const { ownedTab } = await extension.worker.evaluate(() => chrome.storage.local.get('ownedTab'));
  assert.ok(ownedTab.marker);
  const tab = extension.context.pages().find(page => page.url().endsWith('/form'));
  await tab.close();
  const deadline = Date.now() + 2000;
  while ((await extension.worker.evaluate(() => chrome.storage.local.get('ownedTab'))).ownedTab && Date.now() < deadline) {
    await pause(20);
  }
  assert.deepEqual(await extension.worker.evaluate(() => chrome.storage.local.get('ownedTab')), {});
  assert.equal(extension.context.pages()[0].url(), 'about:blank');
});

test('startup closes a tab marked in local storage after session storage is empty', timeout, async t => {
  const extension = await launchExtension();
  t.after(extension.close);
  const optionsUrl = `chrome-extension://${extension.id}/pair.html`;
  const options = await extension.context.newPage();
  await options.goto(optionsUrl);
  await options.evaluate(() => chrome.runtime.sendMessage({}).catch(() => {}));
  const marker = nonce();
  const orphan = await options.evaluate(async marker => {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups?.update(groupId, { title: 'Form Compiler ' + marker });
    await chrome.storage.local.set({ ownedTab: { id: tab.id, windowId: tab.windowId, marker, groupId } });
    await chrome.storage.session.clear();
    return tab.id;
  }, marker);
  const cdp = await extension.context.newCDPSession(options);
  const versions = new Map();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions: changed }) => {
    for (const version of changed) versions.set(version.versionId, version);
  });
  await cdp.send('ServiceWorker.enable');
  const deadline = Date.now() + 4000;
  let version;
  while (!(version = [...versions.values()].find(item => item.runningStatus === 'running' && item.status === 'activated'))) {
    if (Date.now() >= deadline) throw Error('Chrome did not report the running extension worker');
    await pause(20);
  }
  await cdp.send('ServiceWorker.stopWorker', { versionId: version.versionId });
  while (versions.get(version.versionId)?.runningStatus !== 'stopped') {
    if (Date.now() >= deadline) throw Error('Chrome did not stop the extension worker');
    await pause(20);
  }
  await cdp.send('ServiceWorker.startWorker', { scopeURL: new URL('.', optionsUrl).href });
  let live = true;
  while (live && Date.now() < deadline) {
    live = await options.evaluate(orphan => chrome.tabs.get(orphan).then(() => true, () => false), orphan);
    if (live) await pause(20);
  }
  const state = await options.evaluate(() => chrome.storage.local.get('ownedTab'));
  assert.equal(live, false, JSON.stringify(state));
  assert.equal(extension.context.pages()[0].url(), 'about:blank');
});
