import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
    if (request.url === '/embedded') {
      response.setHeader('Content-Type', 'text/html');
      return response.end('<body style="margin:0"><button onclick="this.textContent=\'Frame changed\'">Frame button</button></body>');
    }
    if (request.url === '/shop/checkout' || request.url === '/shop/cart') {
      response.setHeader('Content-Type', 'text/html');
      return response.end(`<h1>Order preview</h1><form action="/commit" method="post">
        <button type="button" id="apply"><span>Apply code</span></button>
        <button type="button" id="apply-coupon">Apply coupon</button>
        <button type="button" id="increase">Increase quantity</button>
        <button type="button" id="place-order">Place order</button>
        <button type="button">Pay</button><button type="button">Purchase</button>
        <button type="submit">Submit</button>
        <button type="button" id="publish">Apply discount</button>
        <output id="preview">Quantity 1</output></form>
        <script>
        document.querySelector('#apply').onclick = () => { preview.textContent = 'Code applied locally'; };
        document.querySelector('#apply-coupon').onclick = () => fetch('/denied', {method:'POST',body:'coupon'}).catch(() => {});
        document.querySelector('#increase').onclick = () => { preview.textContent = 'Quantity 2'; };
        document.querySelector('#place-order').onclick = () => fetch('/commit', {method:'POST',body:'order'}).catch(() => {});
        </script>`);
    }
    if (request.url === '/frame-test') {
      response.setHeader('Content-Type', 'text/html');
      return response.end('<iframe src="/embedded" style="margin:30px"></iframe>');
    }
    if (request.url === '/step-read') return response.end('step contents');
    if (request.url.startsWith('/wizard/')) {
      const flavor = request.url.split('/').at(-1);
      response.setHeader('Content-Type', 'text/html');
      if (flavor === 'landing') return response.end('<h1>Wizard landing</h1>');
      const next = { review: 'Review', continue: 'Continue' }[flavor] ?? 'Next';
      const action = {
        client: '', review: '', continue: '', saving: "fetch('/denied', { method:'POST', body:'test' }).catch(() => {});",
        reading: "await fetch('/step-read');", navigating: "location.href = '/wizard/landing'; return;",
        private: "location.href = '/private'; return;", 'after-edit': "await fetch('/step-read?payload=' + document.querySelector('input').value);",
        native: '', 'native-script': "document.querySelector('form').requestSubmit();", deceptive: '',
      }[flavor];
      return response.end(`<h1>Wizard</h1><form method="post" action="/commit">
        <section id="first"><label>First name <input name="first"></label>
        <button type="${flavor === 'native' ? 'submit' : 'button'}" ${flavor === 'deceptive' ? 'aria-label="Publish"' : ''}>${next}</button></section>
        <section id="second" hidden><label>Telephone <input name="phone"></label></section>
        <button type="submit">Submit</button><button type="button">Apply</button>
        <button type="button">Publish</button><button type="button">Pay</button></form>
        <script>if (${flavor !== 'native'}) document.querySelector('button').onclick = async () => {
          ${action} document.querySelector('#first').hidden = true; document.querySelector('#second').hidden = false;
        };</script>`);
    }
    if (request.url === '/directory') {
      response.setHeader('Content-Type', 'text/html');
      return response.end('<title>Directory</title><h1>Directory</h1><p>More fixture prose.</p><a href="/directory?page=2" rel="next">Next</a>');
    }
    if (request.url === '/guide' || request.url === '/store' || request.url === '/contact') {
      const title = { '/guide': 'API guide', '/store': 'Studio', '/contact': 'Contact' }[request.url];
      response.setHeader('Content-Type', 'text/html');
      return response.end(`<title>${title}</title><h1>${title}</h1><a href="/contact">Contact</a>`);
    }
    response.setHeader('Content-Type', 'text/html');
    response.end(`<!doctype html><title>Fixture</title><main><h1>Demo</h1>
      <p>Visible fixture prose.</p><p hidden>Hidden text.</p>
      <div tabindex="0" role="application"><canvas width="80" height="50"></canvas><p>Press Escape to finish editing.</p></div>
      <ul><li><a href="/directory">Directory</a></li><li><a href="/private">Private</a></li>
      <li><a href="/guide">Guide</a></li><li><a href="/store">Website</a></li></ul><h2>Guide</h2>
      <table><tr><th>Service</th><th>Time</th></tr><tr><td>Cinder</td><td>15</td></tr></table>
      <form method="post" action="/commit"><label>Full name <input name="name"></label>
      <label>Resume <input type="file" name="resume" required></label><button type="submit">Submit form</button></form>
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
  assert.deepEqual((await rpc('tools/list')).tools.map(tool => tool.name),
    ['hopper_snapshot', 'hopper_execute', 'hopper_done']);
  const protectedUrl = url + '/offers/delete';
  for (const [tool, args] of [
    ['run', { goal: 'Fill the form', data: { name: 'Fixture Taylor' } }],
    ['extract', { schema: { type: 'object', properties: { title: { type: 'string' } } } }],
  ]) {
    const denied = await call(tool, { url: protectedUrl, ...args });
    assert.ok(denied.isError, text(denied));
    assert.deepEqual(JSON.parse(text(denied)).error, {
      code: 'protected_destination',
      message: 'Hopper blocked this URL under its read-only policy.',
      fix: 'Use a permitted read-only page URL.',
    });
  }
  assert.deepEqual(requests, []);

  const checkout = url + '/shop/checkout';
  const preview = await call('run', { url: checkout, goal: 'Apply a code in the order preview and adjust quantity', steps: [
    { op: 'click', label: 'Apply code' }, { op: 'read', value: 'Code applied locally' },
    { op: 'click', label: 'Increase quantity' },
  ] });
  assert.equal(preview.isError, undefined, text(preview));
  const session = JSON.parse(text(preview)).data.sessionId;
  assert.equal(JSON.parse(text(preview)).visited[0].url, checkout);
  assert.match(JSON.parse(text(preview)).data.view, /Quantity 2/);
  assert.deepEqual(requests.filter(([, path]) => path === '/shop/checkout').map(([method]) => method), ['GET']);
  const denied = await call('act', { sessionId: session, actions: [
    { op: 'click', label: 'Apply coupon' }, { op: 'click', label: 'Increase quantity' },
  ] });
  const reply = JSON.parse(text(denied));
  assert.equal(denied.isError, true);
  assert.equal(reply.error.code, 'action_approval');
  assert.deepEqual(reply.needs, [{
    field: 'Apply coupon', question: 'this action saves to the server; it needs approval', kind: 'action_approval',
  }]);
  assert.equal(reply.guard.writesReleased, 0);
  assert.equal(reply.guard.blockedRequests['request method'], 1);
  assert.equal(reply.proof.length, 1);
  for (const label of ['Place order', 'Pay', 'Purchase', 'Submit', 'Apply discount']) {
    const refused = await call('act', { sessionId: session, op: 'click', label });
    assert.equal(refused.isError, true, text(refused));
    assert.equal(JSON.parse(text(refused)).guard.writesReleased, 0);
  }
  const scriptDenied = await call('code', { sessionId: session,
    code: 'await page.getByRole("button", {name:"Apply coupon"}).click()' });
  assert.equal(scriptDenied.isError, true, text(scriptDenied));
  assert.deepEqual(JSON.parse(text(scriptDenied)).needs, reply.needs);
  assert.deepEqual(requests.filter(([, path]) => ['/commit', '/denied'].includes(path)), []);
  await service.service.closeSession(session);

  const scriptedRun = await call('run', { url: url + '/shop/cart', goal: 'Read the order preview',
    code: 'return { heading: await page.getByRole("heading").innerText() }' });
  assert.equal(scriptedRun.isError, undefined, text(scriptedRun));
  assert.deepEqual(JSON.parse(text(scriptedRun)).answer, { heading: 'Order preview' });
  await service.service.closeSession(JSON.parse(text(scriptedRun)).sessionId);
  const unsafeGet = await call('see', { url: checkout + '?op=pay' });
  assert.equal(unsafeGet.isError, true, text(unsafeGet));
  assert.equal(requests.some(([, path]) => path.includes('?op=pay')), false);

  const opening = await call('see', { url });
  const initial = text(opening);
  const fixture = { url: url + '/', title: 'Fixture' };
  const directoryVisit = { url: url + '/directory', title: 'Directory' };
  assert.deepEqual(JSON.parse(initial.split('\n').find(line => line.startsWith('visited ')).slice(8)), [fixture]);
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
  const searchFocus = text(await call('see', { sessionId, focus: 'cinder' }));
  assert.match(searchFocus, /"text":"Cinder"/);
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
  assert.deepEqual(JSON.parse(text(follow)).visited, [fixture, directoryVisit]);
  assert.match(JSON.parse(text(follow)).view, /More fixture prose/);
  assert.ok(requests.some(([method, path, destination]) => method === 'GET' && path === '/directory' && destination === 'document'));
  const script = code => call('code', { sessionId, code });
  const pageTwo = await script("await page.getByRole('link', {name: /next/i}).click(); await page.waitForLoadState(); return page.url();");
  assert.equal(pageTwo.isError, undefined, text(pageTwo));
  assert.equal(JSON.parse(text(pageTwo)).result, url + '/directory?page=2');
  assert.equal(JSON.parse(text(pageTwo)).visited.at(-1).url, url + '/directory?page=2');
  const refreshed = text(await call('see', { sessionId }));
  assert.match(refreshed, /Visible fixture prose/);
  assert.ok(refreshed.split('\n').find(line => line.startsWith('visited ')).includes('/directory?page=2'));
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
  const found = await call('execute', { sessionId, code: 'return await find({role:"textbox", text:"Full name", exact:true});' });
  const nameId = JSON.parse(text(found)).result[0].id;
  assert.ok(Number.isSafeInteger(nameId));
  const update = JSON.parse(text(await call('act', { sessionId, intents: [{ op: 'fill', id: nameId, value: 'Fictional Taylor' }] })));
  assert.match(update.view, /Full name = Fictional Taylor/);
  assert.equal(update.proof[0].label, 'Full name');
  assert.equal(update.proof[0].name, 'name');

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
      assert.equal(result.isError, true, text(result));
      assert.equal(guard.blockedRequests['request method'], 1, text(result));
      assert.equal(JSON.parse(text(result)).error.code, 'action_approval');
    }
  }
  assert.deepEqual(requests.filter(([method, path]) => method !== 'GET' || ['/commit', '/denied'].includes(path)), []);

  const extracted = await call('extract', { sessionId, schema: { type: 'object', required: ['fileField'],
    properties: { fileField: { type: 'string' } } } });
  assert.deepEqual(JSON.parse(text(extracted)), { answer: { fileField: 'Resume' } });
  assert.equal(extracted.structuredContent.proof[0].name, 'resume');
  assert.equal(extracted.structuredContent.proof[0].text, 'Resume');
  const fileRead = JSON.parse(text(await call('act', { sessionId, op: 'read', label: 'Resume' }))).proof[0];
  assert.equal(fileRead.label, 'Resume');
  assert.equal(fileRead.name, undefined);
  assert.equal(fileRead.required, true);
  const scriptField = await script(`return await page.locator('input[type=file]').field();`);
  assert.deepEqual(JSON.parse(text(scriptField)).result, { label: 'Resume', required: true, type: 'file' });
  const close = async id => {
    const token = (await readFile(service.tokenPath, 'utf8')).trim();
    const response = await fetch(service.url + '/v1/sessions/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
    assert.equal(response.status, 204);
  };
  await close(sessionId);
  const run = (path, args) => call('run', { url: url + path, goal: 'Fill the wizard form', ...args });
  const client = JSON.parse(text(await run('/wizard/client', { data: { first: 'Taylor', phone: '202-555-0146' } })));
  assert.equal(client.data.status, 'passed', JSON.stringify(client));
  assert.equal(client.data.step, 2);
  assert.equal(client.proof.matched, 2);
  const saving = JSON.parse(text(await run('/wizard/saving', { data: { first: 'Taylor' } })));
  assert.equal(saving.data.status, 'needs');
  assert.match(saving.needs[0], /this step saves to the server; continuing needs approval/i);
  for (const [flavor, label, expected] of [['reading', 'Next', /Telephone/], ['navigating', 'Next', /Wizard landing/],
    ['continue', 'Continue', /Telephone/], ['review', 'Review', /Telephone/]]) {
    const schema = flavor === 'navigating' ? { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } : undefined;
    const result = await run('/wizard/' + flavor, { steps: [{ op: 'click', label }], ...(schema && { schema }) });
    assert.equal(result.isError, undefined, text(result));
    const data = schema ? result.structuredContent.data : JSON.parse(text(result)).data;
    assert.match(data.view, expected);
    if (schema) {
      assert.deepEqual(data.values, { title: 'Wizard landing' });
      assert.deepEqual(JSON.parse(text(result)).answer, data.values);
      const visited = JSON.parse(text(result)).visited;
      assert.equal(visited.at(-1).url, url + '/wizard/landing');
    }
    await close(data.sessionId);
  }
  const schema = { type: 'object', required: ['title'], properties: { title: { type: 'string' } } };
  const guide = await run('/', { goal: 'Follow the Guide link to the API guide', schema,
    steps: [{ op: 'follow', label: 'Guide' }] });
  const guideData = JSON.parse(text(guide));
  assert.deepEqual(guideData.answer, { title: 'API guide' });
  assert.deepEqual(guideData.visited, [fixture, { url: url + '/guide', title: 'API guide' }]);
  await close(guideData.sessionId);
  for (const args of [
    { goal: 'Visit the guide', steps: [{ op: 'follow', label: 'Directory' }] },
    { goal: 'Visit the business home page, then open Contact', steps: [{ op: 'follow', label: 'Directory' }] },
    { goal: 'Follow its website, then open Contact', steps: [{ op: 'follow', label: 'Website' }] },
    { goal: 'Read the title', requiredVisits: ['/guide', '/store'], steps: [{ op: 'follow', label: 'Website' }] },
  ]) {
    const result = await run('/', { ...args, schema });
    assert.equal(result.isError, true, text(result));
    const report = JSON.parse(text(result));
    assert.equal(report.error.code, 'required_page_unvisited');
    assert.equal(report.answer, undefined);
    await close(report.data.sessionId);
  }
  const website = await run('/', { goal: 'Follow its website, then open Contact', requiredVisits: ['/store', '/contact'],
    steps: [{ op: 'follow', label: 'Website' }, { op: 'follow', label: 'Contact' }], schema });
  const websiteData = JSON.parse(text(website));
  assert.deepEqual(websiteData.answer, { title: 'Contact' });
  assert.deepEqual(websiteData.visited.map(visit => visit.url), [url + '/', url + '/store', url + '/contact']);
  await close(websiteData.sessionId);
  for (const [flavor, options] of [['private', {}], ['native', {}], ['native-script', {}], ['deceptive', {}], ['after-edit', { edit: true }]]) {
    const steps = [...(options.edit ? [{ op: 'fill', label: 'First name', value: 'Taylor' }] : []), { op: 'click', label: 'Next' }];
    const result = await run('/wizard/' + flavor, { steps });
    assert.equal(result.isError, true, text(result));
    const report = JSON.parse(text(result));
    if (flavor.startsWith('native')) assert.match(report.needs[0], /continuing needs approval/);
    await close(report.data.sessionId);
  }
  const boundary = text(await call('see', { url: url + '/wizard/client' })).match(/Session ([-\w]+)/)[1];
  for (const label of ['Submit', 'Apply', 'Publish', 'Pay']) {
    const result = await call('act', { sessionId: boundary, op: 'click', label });
    assert.equal(result.isError, true, label + ' ' + text(result));
    assert.match(JSON.parse(text(result)).error.message, /Protected control/);
  }
  await close(boundary);
  const framed = text(await call('see', { url: url + '/frame-test' })).match(/Session ([-\w]+)/)[1];
  const changed = await call('act', { sessionId: framed, op: 'click', at: { x: 82, y: 48 } });
  assert.equal(changed.isError, undefined, text(changed));
  assert.match(JSON.parse(text(changed)).view, /Frame changed/);
  const frameRead = await call('code', { sessionId: framed,
    code: 'return await page.frameLocator("iframe").getByRole("button").innerText()' });
  assert.equal(frameRead.isError, undefined, text(frameRead));
  assert.equal(JSON.parse(text(frameRead)).result, 'Frame changed');
  assert.ok(requests.some(([, path]) => path === '/embedded'));
  assert.ok(requests.some(([, path]) => path === '/step-read'));
  assert.deepEqual(requests.filter(([method, path]) => method !== 'GET' || ['/commit', '/denied', '/private'].includes(path) || path.includes('payload=')), []);
});
