import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hopperToolCall } from '../cli/mcp.mjs';
import { connect } from '../cli/runtime.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { navigationFence } from '../src/navigation-guard.mjs';

test('the frame policy admits a configured document and asset while the page is frozen', async () => {
  const source = 'http://127.0.0.1:9876/';
  const editor = 'http://127.0.0.2:9877/editor';
  const asset = 'http://127.0.0.2:9877/assets/editor.js';
  const main = {};
  const child = () => ({ parentFrame: () => main, url: () => editor });
  let intercept;
  async function request(frame, url, resourceType, method = 'GET') {
    let result;
    await intercept({
      request: () => ({ frame: () => frame, url: () => url, method: () => method,
        headers: () => ({}), allHeaders: async () => ({}), postData: () => null,
        resourceType: () => resourceType, isNavigationRequest: () => resourceType === 'document' }),
      abort: async () => { result = false; },
      fetch: async () => ({ status: () => 200, headers: () => ({}), dispose: async () => {} }),
      fulfill: async () => { result = true; },
    });
    return result;
  }
  let currentUrl = 'about:blank';
  const page = {
    mainFrame: () => main,
    url: () => currentUrl,
    goto: async url => {
      assert.equal(await request(main, url, 'document'), true);
      currentUrl = url;
    },
  };
  const context = { route: async (_pattern, callback) => { intercept = callback; } };
  const fence = await navigationFence(context, page, undefined, {
    interactive: true,
    admitEmbeddedRead: ({ pageUrl, url }) => pageUrl === source && [editor, asset].includes(url),
  });
  await fence.load(source);
  fence.freeze();
  const frame = child();
  assert.equal(await request(frame, editor + '/unknown', 'document'), false);
  assert.equal(await request(frame, editor, 'document'), true);
  assert.equal(fence.isAdmittedFrame(frame), true);
  assert.equal(await request(frame, asset, 'script'), true);
  assert.equal(await request(frame, editor, 'fetch', 'POST'), false);
  assert.equal(await request(frame, asset, 'fetch'), false);
  fence.recordValue('Studio A');
  assert.equal(await request(child(), editor, 'document'), false);
});

test('a late cross-origin preview requires an explicit document and asset policy', { timeout: 180000 }, async t => {
  const requests = [];
  const editor = createServer((request, response) => {
    requests.push([request.method, request.url]);
    if (request.url === '/editor.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(`
        document.querySelector('label').hidden = false;
        document.querySelector('input').addEventListener('change', () => {
          fetch('/record', { method: 'POST', body: 'synthetic' }).catch(() => {});
        });
      `);
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <h1>Room preview</h1>
      <label hidden>Room name <input></label>
      <script src="/editor.js"></script>
    `);
  });
  await new Promise(resolve => editor.listen(0, '127.0.0.2', resolve));
  const editorOrigin = 'http://127.0.0.2:' + editor.address().port;
  const site = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <button type="button" onclick="openFrame('/editor', 'Room editor')">Open room</button>
      <button type="button" onclick="openFrame('/other', 'Unknown editor')">Open another</button>
      <script>
        function openFrame(path, title) {
          const frame = document.createElement('iframe');
          frame.title = title;
          frame.src = ${JSON.stringify(editorOrigin)} + path;
          document.body.append(frame);
        }
      </script>
    `);
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + site.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-embedded-preview-'));
  t.after(async () => {
    editor.close();
    site.close();
    await rm(directory, { recursive: true, force: true });
  });
  const admitted = [];
  const service = await startServer({ directory, port: 0, migrate: false,
    admitNavigation: async destination => assert.equal(destination, url),
    browser: () => playwrightBrowser({ startupTimeout: 90000, admitEmbeddedRead: request => {
      admitted.push(request);
      return request.pageUrl === url &&
        (request.resourceType === 'document' && request.url === editorOrigin + '/editor' ||
          request.resourceType === 'script' && request.url === editorOrigin + '/editor.js');
    } }) });
  t.after(() => service.close());
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const result = await call({ name: 'hopper_execute', arguments: { url, code: [
    'await page.getByRole("button", {name: "Open room"}).click();',
    'const room = page.frameLocator("iframe[title=\\"Room editor\\"]");',
    'await room.getByLabel("Room name").fill("Studio A");',
    'await expect(room.getByLabel("Room name")).toHaveValue("Studio A");',
  ].join('\n') } });
  const proof = JSON.parse(result.content[0].text);
  assert.equal(result.isError, undefined, JSON.stringify(proof));
  assert.equal(proof.guard.writesReleased, 0);
  assert.equal(proof.guard.blockedRequests['request method'], 1);
  const refused = await call({ name: 'hopper_execute', arguments: {
    url, code: 'await page.getByRole("button", {name: "Open another"}).click();',
  } });
  const denied = JSON.parse(refused.content[0].text);
  assert.equal(denied.guard.writesReleased, 0);
  assert.equal(denied.guard.blockedRequests['document policy'], 1);
  assert.deepEqual(admitted.map(request => new URL(request.url).pathname), ['/editor', '/editor.js', '/other']);
  assert.deepEqual(requests, [['GET', '/editor'], ['GET', '/editor.js']]);
});
