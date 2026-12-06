import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hopperToolCall, programTools } from '../cli/mcp.mjs';
import { connect } from '../cli/runtime.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { executeProgram } from '../server/mcp-execute.mjs';
import { callVerb } from '../server/v2.mjs';

test('deep inspection requires an explicit request on a first view', async () => {
  const requests = [];
  const service = {
    session: async (_url, _source, _adapter, viewOptions) => {
      requests.push(viewOptions.deep);
      return { view: {}, safety: { verified: true }, sessionId: 'session' };
    },
  };
  const input = { url: 'http://fixture.invalid/', interactive: true };
  const context = { service, admit: async () => {} };
  await callVerb('see', input, context);
  await callVerb('see', { ...input, deep: true }, context);
  assert.deepEqual(requests, [false, true]);
  assert.deepEqual(programTools.map(tool => tool.name), ['hopper_snapshot', 'hopper_execute', 'hopper_done']);
});

test('statement receipts count loop executions without exhausting the receipt budget', async () => {
  const result = await executeProgram({
    code: 'let pixels = 0;\nfor (let i = 0; i < 4096; i++) pixels++;\nawait expect(pixels, 4096);\nreturn pixels;',
    browser: { url: () => 'http://fixture.invalid/', viewport: () => undefined },
  });
  assert.equal(result.failed, undefined);
  assert.equal(result.result, 4096);
  assert.equal(result.statements.find(row => row.statement === 'pixels++;').executions, 4096);
});

test('execute reads after acting, proves edits, returns failures, and replays through the fence', { timeout: 180000 }, async t => {
  const requests = [];
  let upgrades = 0;
  const origin = createServer((request, response) => {
    requests.push([request.method, request.url]);
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/frame') {
      return response.end('<label>Badge <input placeholder="Type badge"></label><button type="button" ' +
        'onclick="document.querySelector(\'output\').hidden = false">Preview badge</button><output hidden>Badge ready</output>');
    }
    if (request.url === '/wizard') {
      return response.end('<main><button type="button" onclick="document.querySelector(\'section\').hidden = false">' +
        'Open draft</button><section hidden><label>Draft note <input></label></section></main>');
    }
    response.end(`<!doctype html><title>Program fixture</title>
      <style>#menu ul {display:none} #menu:hover ul {display:block}
        #cover {position:relative;width:160px} #cover span {position:absolute;inset:0;z-index:2}</style>
      <main>
      <label>Name <input name="name"></label>
      <label>Date <input type="date"></label>
      <label><input type="checkbox"> Confirm details</label>
      <input type="file" aria-label="Attachment">
      <label>Size <select><option>Small</option><option>Large</option></select></label>
      <button onclick="document.querySelector('output').hidden = false">Open</button>
      <output hidden>Opened</output>
      <button id="local" onclick="fetch('/write', {method:'POST', body:'test'}).catch(() => {})">Update preview</button>
      <button id="socket" onclick="new WebSocket(location.origin.replace('http:', 'ws:') + '/socket')">Connect preview</button>
      <nav id="menu"><span>Reports</span><ul><li><a href="/daily">Daily report</a></li></ul></nav>
      <div id="cover"><button>Covered action</button><span>Overlay</span></div>
      <section aria-label="Dispatch"><label>Contact <input></label></section>
      <section aria-label="Intake"><label>Contact <input></label></section>
      <button type="button" onclick="const input = document.querySelector('[name=name]'); input.replaceWith(input.cloneNode())">Refresh roster</button>
      <iframe title="Badge editor" src="/frame"></iframe>
      <div id="react">Delegated action</div>
      <label>Color <input list="colors"></label>
      <datalist id="colors"><option label="Blue" value="Blue"><option label="Red" value="Red"></datalist>
      <canvas class="paint" width="2" height="2"></canvas>
      <script>
        document.querySelector('#react').__reactProps$fixture = { onClick: () => history.pushState({}, '', '/daily') };
        const context = document.querySelector('canvas').getContext('2d');
        context.fillStyle = '#00ff00';
        context.fillRect(0, 0, 2, 2);
      </script>
    </main>`);
  });
  origin.on('upgrade', (_request, socket) => { upgrades++; socket.destroy(); });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + origin.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-execute-'));
  t.after(async () => {
    origin.close();
    await rm(directory, { recursive: true, force: true });
  });
  const service = await startServer({ directory, port: 0, maxSessions: 2, migrate: false,
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  t.after(() => service.close());
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const execute = async args => {
    const result = await call({ name: 'hopper_execute', arguments: args });
    return { ...JSON.parse(result.content[0].text), isError: result.isError };
  };
  const code = [
    'const [name] = await find({role:"textbox", text:"Name", exact:true});',
    'if (name) await fill(name, "Taylor");',
    'const [small, large] = await options("Size");',
    'if (large === "Large") await choose("Size", large);',
    'await page.getByRole("button", {name:/^Open$/}).click();',
    'const opened = await find("Opened");',
    'await expect(opened.length, 1, "Output becomes visible");',
    'await expect((await read(name)).value, "Taylor", "Name read-back");',
    'return {name: (await read(name)).value, size: (await read("Size")).value};',
  ].join('\n');
  const first = await execute({ url, code });
  assert.equal(first.isError, undefined, JSON.stringify(first));
  assert.deepEqual(first.result, { name: 'Taylor', size: 'Large' });
  assert.ok(first.planId);
  assert.ok(first.statements.some(row => row.line === 2 && row.operations.some(item => item.op === 'fill')));
  assert.match(first.diff, /Opened|Taylor/);
  const plan = JSON.parse(await readFile(join(directory, 'programs', first.planId + '.json'), 'utf8'));
  assert.equal(plan.code, code);
  const deep = await client.api.see({ sessionId: first.sessionId, interactive: true, deep: true, detail: 'full' });
  assert.match(deep.data.text, /Reports.*\[hover: Daily report\]/);
  assert.match(deep.data.text, /Covered action.*\[covered\]/);
  assert.match(deep.data.text, /Delegated action.*\[navigate\]/);
  assert.match(deep.data.text, /Color.*\[Blue, Red\]/);
  assert.doesNotMatch(deep.data.text, /\n[^\n]*→ \/daily/);
  const geometry = await execute({ sessionId: first.sessionId, code:
    'const [canvas] = await find({role:"canvas"}); const bounds = await box(canvas); const pixels = await canvasPixels(canvas, {width:2,height:2}); const className = await page.locator("canvas").getAttribute("class"); return {width:bounds.width, rgba:pixels.rgba.slice(0,4), className};' });
  assert.deepEqual(geometry.result, { width: 2, rgba: [0, 255, 0, 255], className: 'paint' });

  const replay = await execute({ url, planId: first.planId });
  assert.equal(replay.isError, undefined, JSON.stringify(replay));
  assert.deepEqual(replay.result, first.result);
  const bad = await execute({ sessionId: first.sessionId, code: 'const n = (await read("Name")).value;\nawait expect(n, null, "Read-back mismatch");' });
  assert.equal(bad.isError, true);
  assert.equal(bad.failure.line, 2);
  assert.equal(bad.failure.statement, 'await expect(n, null, "Read-back mismatch");');
  assert.equal(bad.failure.expected, null);
  assert.equal(bad.failure.saw, 'Taylor');
  assert.match(bad.view, /Taylor/);
  const blocked = await execute({ sessionId: first.sessionId, code: 'await page.locator("#local").click();' });
  assert.equal(blocked.isError, true, JSON.stringify(blocked));
  assert.equal(blocked.guard.writesReleased, 0);
  assert.ok(blocked.requests.some(request => request.method === 'POST' && request.outcome === 'failed'));
  assert.ok(requests.every(([method]) => method === 'GET'));
  const socket = await execute({ sessionId: first.sessionId, code: 'await page.locator("#socket").click();' });
  assert.ok(socket.requests.some(request => request.method === 'WEBSOCKET' && request.outcome === 'blocked'));
  assert.equal(upgrades, 0);

  await client.api.close(replay.sessionId);
  const before = await client.api.interact('snapshot', { sessionId: first.sessionId });
  assert.match(before.data.text, /Type badge|Badge/);
  const batch = await execute({ sessionId: first.sessionId, code: [
    'const [name] = await find({ text: "Name", exact: true, role: "textbox" });',
    'await page.getByRole("button", { name: "Refresh roster" }).click();',
    'await page.getByRef(name.ref).fill("Avery");',
    'await page.getByLabel("Size").selectOption({label: "Small"});',
    'await page.getByLabel("Date").fill("2026-12-06");',
    'await page.getByRole("checkbox", { name: "Confirm details" }).check();',
    'await page.getByLabel("Attachment").setInputFiles("anorha-test.pdf");',
    'const frame = page.frameLocator("iframe");',
    'await frame.getByPlaceholder("Type badge").fill("B-123");',
    'await frame.getByRole("button", { name: "Preview badge" }).click();',
    'await expect(frame.getByText("Badge ready")).toBeVisible();',
    'await expect(page.getByLabel("Name")).toHaveValue("Avery");',
    'return await done({ fields: [{ ref: name.ref, value: "Avery" }] });',
  ].join('\n') });
  assert.equal(batch.isError, undefined, JSON.stringify(batch));
  assert.equal(batch.result.status, 'done');
  assert.equal(batch.result.claim, 'done');
  assert.equal(batch.result.guard.writesReleased, 0);
  assert.ok(batch.proof.some(row => row.op === 'fill' && row.reResolved?.ref));
  const after = await client.api.interact('snapshot', { sessionId: first.sessionId });
  assert.equal(after.data.text, undefined);
  assert.match(after.data.diff, /Avery|Small|B-123/);
  const noChange = await client.api.interact('snapshot', { sessionId: first.sessionId });
  assert.equal(noChange.data.diff, '');
  const completion = await client.api.interact('done', { sessionId: first.sessionId, preview: 'Unknown preview' });
  assert.equal(completion.data.result.status, 'unknown');
  assert.equal(completion.data.result.claim, 'done');
  const ambiguous = await execute({ sessionId: first.sessionId, code: 'await page.getByLabel("Contact").fill("Taylor");' });
  assert.match(ambiguous.error.message, /Ambiguous locator.*Contact/);
  assert.match(ambiguous.failure.saw.next, /page.getByRef\("n\d+"\).fill\("Taylor"\)/);
  const typo = await execute({ sessionId: first.sessionId, code: 'await page.getByLabl("Name").fill("Avery");' });
  assert.match(typo.error.message, /Unsupported page.getByLabl.*page.getByLabel/);
  const draft = await execute({ url: new URL('wizard', url).href, code: [
    'await page.getByRole("button", { name: "Open draft" }).click();',
    'await page.getByLabel("Draft note").fill("Call the workshop");',
    'await expect(page.getByLabel("Draft note")).toHaveValue("Call the workshop");',
  ].join('\n') });
  assert.equal(draft.isError, undefined, JSON.stringify(draft));
});
