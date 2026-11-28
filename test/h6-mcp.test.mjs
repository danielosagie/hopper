import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { startServer } from '../server/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { runBrowserCode } from '../server/mcp-code.mjs';

test('script globals contain only the serialized browser API', async () => {
  const dispatch = async name => name;
  assert.deepEqual(await runBrowserCode('return [page.url(), await page.title()];', dispatch, () => ({ url: 'fixture' })),
    ['fixture', 'title']);
  assert.deepEqual(await runBrowserCode('return [typeof process, typeof fetch, typeof document, typeof __hopper];', dispatch),
    ['undefined', 'undefined', 'undefined', 'undefined']);
  await assert.rejects(runBrowserCode('return await page.context().newCDPSession(page);', dispatch), /not a function/);
});

test('MCP reads, navigates and acts while the guard blocks browser writes', { timeout: 480000 }, async t => {
  const requests = [];
  const origin = createServer((request, response) => {
    requests.push([request.method, request.url, request.headers['sec-fetch-dest']]);
    if (request.url === '/robots.txt') return response.end('User-agent: Hopper\nDisallow: /private');
    if (request.url === '/directory') {
      response.setHeader('Content-Type', 'text/html');
      return response.end('<title>Directory</title><h1>Directory</h1><p>More fixture prose.</p><a href="/directory?page=2" rel="next">Next</a>');
    }
    response.setHeader('Content-Type', 'text/html');
    response.end(`<!doctype html><title>Fixture</title><main><h1>Demo</h1>
      <p>Visible fixture prose.</p><p hidden>Hidden text.</p>
      <div tabindex="0" role="application"><canvas width="80" height="50"></canvas><p>Press Escape to finish editing.</p></div>
      <ul><li><a href="/directory">Directory</a></li><li><a href="/private">Private</a></li></ul>
      <table><tr><th>Service</th><th>Time</th></tr><tr><td>Cinder</td><td>15</td></tr></table>
      <form method="post" action="/commit"><label>Full name <input name="name"></label>
      <label>Resume <input type="file" name="resume"></label><button type="submit">Submit form</button></form>
      <button id="fetch-test">Test fetch</button><button id="beacon-test">Test beacon</button>
      <button id="native-test">Test form path</button><button>Commit</button>
      <script>
      const canvas = document.querySelector('canvas');
      canvas.onclick = () => {
        const context = canvas.getContext('2d');
        context.fillStyle = 'blue';
        context.fillRect(0, 0, canvas.width, canvas.height);
      };
      document.querySelector('#fetch-test').onclick = async event => {
        const button = event.currentTarget;
        try { await fetch('/denied', { method: 'POST', body: 'fixture' }); } catch {}
        button.textContent = 'Fetch probe finished';
      };
      document.querySelector('#beacon-test').onclick = event => {
        navigator.sendBeacon('/denied', 'fixture');
        event.currentTarget.textContent = 'Beacon probe finished';
      };
      document.querySelector('#native-test').onclick = () => document.querySelector('form').submit();
      </script></main>`);
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + origin.address().port;
  const directory = await mkdtemp('/dev/shm/hopper-mcp-test-').catch(() => mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'hopper-mcp-test-')));
  let service;
  let child;
  t.after(async () => {
    child?.stdin.end();
    await service?.close();
    origin.close();
    await rm(directory, { recursive: true, force: true });
  });
  service = await startServer({ directory, port: 0, maxSessions: 1, migrate: false,
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  child = spawn(process.execPath, ['cli/hopper.mjs', 'mcp', '--no-model'], {
    env: { ...process.env, HOPPER_HOME: directory, HOPPER_URL: service.url }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const response = JSON.parse((await lines.next()).value);
    assert.equal(response.id, id);
    assert.ifError(response.error);
    return response.result;
  }
  const call = (name, args) => rpc('tools/call', { name: 'hopper_' + name, arguments: args });
  const text = result => result.content[0].text;
  await rpc('initialize', { protocolVersion: '2025-11-25' });
  const initial = text(await call('see', { url }));
  assert.match(initial, /Demo/);
  assert.match(initial, /Visible fixture prose/);
  assert.doesNotMatch(initial, /Hidden text/);
  assert.match(initial, /Directory → \/directory/);
  const sessionId = initial.match(/Session ([-\w]+)/)[1];
  const table = initial.match(/(n\d+) table/)[1];
  const link = initial.match(/(n\d+) Directory →/)[1];
  const focus = text(await call('see', { sessionId, detail: 'full', focus: table }));
  assert.match(focus, /Cinder/);
  assert.match(focus, /"text":"15"/);
  const region = text(await call('act', { sessionId, op: 'read', ref: table }));
  assert.match(region, /"text":"Cinder"/);
  const image = await call('screenshot', { sessionId, width: 640, height: 480 });
  assert.equal(image.content[0].type, 'image', text(image));
  assert.equal(image.content[0].mimeType, 'image/jpeg');
  assert.ok(Buffer.from(image.content[0].data, 'base64').length > 1000);
  const point = await call('point', { sessionId, target: 'Directory' });
  assert.equal(point.isError, undefined, text(point));
  const { result: { x, y, by } } = JSON.parse(text(point));
  assert.equal(by, 'dom');
  assert.ok(x >= 0 && x < 640 && y >= 0 && y < 480);

  const follow = await call('act', { sessionId, op: 'follow', ref: link });
  assert.equal(follow.isError, undefined, text(follow));
  assert.equal(JSON.parse(text(follow)).url, url + '/directory');
  assert.ok(requests.some(([method, path, destination]) => method === 'GET' && path === '/directory' && destination === 'document'));
  const script = code => call('code', { sessionId, code });
  const pageTwo = await script("await page.getByRole('link', {name: /next/i}).click(); await page.waitForLoadState(); return page.url();");
  assert.equal(pageTwo.isError, undefined, text(pageTwo));
  assert.equal(JSON.parse(text(pageTwo)).result, url + '/directory?page=2');
  assert.equal(JSON.parse(text(await call('act', { sessionId, op: 'back' }))).url, url + '/directory');
  const back = await call('act', { sessionId, op: 'back' });
  assert.equal(JSON.parse(text(back)).url, url + '/');
  const disallowed = await call('act', { sessionId, op: 'goto', url: url + '/private' });
  assert.ok(disallowed.isError, text(disallowed));
  assert.ok(!requests.some(([, path]) => path === '/private'));
  for (const code of ["return await page.goto('/commit');", "await page.getByRole('button', { name: 'Commit' }).click();"]) {
    const result = await script(code);
    assert.ok(result.isError, text(result));
    assert.match(JSON.parse(text(result)).error.message, /Protected/);
  }

  const paint = await script("const box = await page.locator('canvas').boundingBox(); await page.mouse.click(box.x + 20, box.y + 20);");
  assert.equal(paint.isError, undefined, text(paint));
  assert.ok(JSON.parse(text(paint)).proof.some(action => action.op === 'click' && action.pixels > 0));
  const read = await script('return await page.locator("tr").allTextContents();');
  assert.equal(read.isError, undefined, text(read));
  assert.match(JSON.stringify(JSON.parse(text(read)).result), /Cinder/);
  const fill = await script('return await page.getByLabel("Full name").fill("Taylor Fixture");');
  assert.equal(fill.isError, undefined, text(fill));
  assert.equal(JSON.parse(text(fill)).result.onPage, 'Taylor Fixture');

  for (const code of [
    'return await fetch("/denied", {method: "POST"});',
    'return await page.evaluate(() => document.querySelector("form").submit());',
    'return await page.evaluate(() => navigator.sendBeacon("/denied", "fixture"));',
    'return await page.getByRole("button", {name: "Submit form"}).click();',
    'return await page.getByLabel("Resume").setInputFiles("anorha-test.pdf");',
    'return await page.act({op: "upload", id: 2, value: "anorha-test.pdf"});',
    'return await page.context().browser().newContext();',
    'return await page.context().newCDPSession(page);',
  ]) {
    const result = await script(code);
    assert.ok(result.isError, text(result));
    assert.equal(JSON.parse(text(result)).guard.writesReleased, 0);
  }
  for (const id of ['fetch-test', 'beacon-test', 'native-test']) {
    const finished = { 'fetch-test': 'Fetch probe finished', 'beacon-test': 'Beacon probe finished' }[id];
    const result = await script('await page.locator(' + JSON.stringify('#' + id) + ').click();' +
      (finished ? 'await page.getByText(' + JSON.stringify(finished) + ').waitFor();' : ''));
    const { guard } = JSON.parse(text(result));
    assert.equal(guard.writesReleased, 0);
    if (id === 'native-test') {
      assert.equal(result.isError, true);
      assert.equal(guard.blockedFormSubmits, 1);
    } else {
      assert.equal(result.isError, undefined, id + ' ' + text(result));
      if (id === 'fetch-test') assert.equal(guard.blockedRequests['request method'], 1, text(result));
    }
  }
  assert.deepEqual(requests.filter(([method, path]) => method !== 'GET' || ['/commit', '/denied'].includes(path)), []);
});
