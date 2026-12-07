import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hopperToolCall, programTools } from '../cli/mcp.mjs';
import { connect } from '../cli/runtime.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { executeProgram } from '../server/mcp-execute.mjs';
import { bindLiteralInputs } from '../server/mcp-program.mjs';
import { callVerb, envelope } from '../server/v2.mjs';
import { interact } from '../server/mcp-session.mjs';
import { badRequest } from '../server/errors.mjs';

test('model replies omit host telemetry and preserve recovery details', async () => {
  const sample = { loadavg: '1 2 3', ioAvg10: { full: 1 }, memory: { freeBytes: 42 } };
  const timing = { ms: 8, start: sample, end: sample };
  const proof = [{ timing: { dispatch: timing }, saw: { field: 'Draft' } }];
  const reply = envelope({ data: { sessionId: 'session' }, proof, timings: { action: timing } }, 'http://127.0.0.1', performance.now());
  assert.deepEqual(reply.proof[0].timing.dispatch, { ms: 8 });
  assert.deepEqual(reply.timings.action, { ms: 8 });
  assert.equal(proof[0].timing.dispatch.start.memory.freeBytes, 42);
  const call = hopperToolCall(async () => ({ api: { interact: async () => reply } }));
  const result = await call({ name: 'hopper_act', arguments: { sessionId: 'session', op: 'click', ref: 'n7' } });
  assert.doesNotMatch(result.content[0].text, /"timing"|loadavg|ioAvg10|freeBytes/);

  const intent = await callVerb('act', { sessionId: 'session', intents: [{ id: 7, op: 'fill', value: 'Avery' }] }, {
    service: {
      act: async () => { throw badRequest('Intent does not match an available field'); },
      view: async () => ({ view: { json: [{ id: 7, visible: true, kind: 'dropdown', label: 'Team' }] } }),
    },
  });
  assert.match(intent.error.message, /Intent does not match an available field/);
  assert.match(intent.error.fix, /hopper_snapshot/);
  assert.deepEqual(intent.error.candidates, [{ id: 7, op: 'choose', hint: 'Team' }]);
});

test('a legacy browser action with a nested error is unverified and stops its batch', async () => {
  let calls = 0;
  const browser = { url: () => 'https://fixture.invalid/', visits: () => [], primitive: async () => {
    calls++;
    return { error: 'Value did not survive read-back' };
  } };
  const session = { runId: 'session', target: { browser }, observed: { nodes: [] }, controls: [] };
  const engine = { observe: async () => {}, audit: async () => ({ verified: true, writesReleased: 0,
    blockedClicks: 0, blockedFormSubmits: 0, requests: [] }) };
  const result = await interact(session, engine, 'act', { actions: [{ op: 'click' }, { op: 'click' }] }, async () => {});
  assert.equal(calls, 1);
  assert.equal(result.failed, true);
  assert.equal(result.receipts[0].verified, false);
  assert.match(result.receipts[0].error, /Value did not survive read-back/);
  const gated = await interact({ ...session, gate: 'account gate' }, engine, 'act', { actions: [{ op: 'click' }] }, async () => {});
  assert.equal(calls, 1);
  assert.match(gated.receipts[0].error, /Page is gated: account gate/);
  assert.match(gated.receipts[0].saw.next, /^hopper_snapshot\(\{"sessionId":"session"/);
});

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

test('saved literals and returned values can follow a disclosure sampled after a browser action', async () => {
  function fixture(value, initiallyOpen = false) {
    const root = { type: 9, tag: '#document', attrs: {}, children: [] };
    const visible = { nodes: new Map(), entries: new Map(), text: '' };
    function add(tag, parent, attrs = {}, text) {
      const index = parent.children.length;
      const node = { tag, parent, attrs, index, type: 1, visible: true, children: [] };
      parent.children.push(node);
      if (text) node.children.push({ type: 3, text, visible: true });
      return node;
    }
    const roster = add('section', root, { 'aria-label': 'Personnel' });
    const list = add('dl', roster);
    const label = add('dt', list, {}, 'Badge');
    const definition = add('dd', list, {}, value);
    definition.backend = 20;
    const field = add('input', root, { 'aria-label': 'Badge' });
    const open = { ...visible, nodes: new Map([['n19', label], ['n20', definition]]),
      entries: new Map([['n19', { text: 'Badge' }], ['n20', { text: value }]]) };
    let current = initiallyOpen ? open : visible;
    let filled;
    return {
      current: () => current,
      browser: { url: () => 'http://fixture.invalid/', viewport: () => undefined },
      audit: async () => {},
      scriptCall: async (command, spec, method, ...args) => {
        const step = args.pop();
        if (method === 'click') current = open;
        if (method === 'fill') {
          await step.observe(current, field, spec);
          filled = args[0];
        }
        if (command === 'assertLocator') assert.deepEqual(args[1], [filled]);
        return { verified: true };
      },
    };
  }
  const bound = bindLiteralInputs([
    'await page.getByRole("button", {name:"Open roster"}).click();',
    'const badge = page.getByLabel("Badge");',
    'await badge.fill("AB-12");',
    'await expect(badge).toHaveValue("AB-12");',
    'return {badge:"AB-12", status:"draft"};',
  ].join('\n'));
  const first = await executeProgram({ ...fixture('AB-12'), ...bound });
  assert.equal(first.failed, undefined);
  assert.deepEqual(first.result, { badge: 'AB-12', status: 'draft' });
  const [name] = Object.keys(first.pageInputs);
  assert.equal(first.pageInputs[name]?.after, true);
  const code = bound.codeWithPageInputs(first.pageInputs);
  assert.doesNotMatch(code, /AB-12/);

  const replay = { code, inputs: {}, savedPageInputs: first.pageInputs };
  const revised = await executeProgram({ ...fixture('CD-34'), ...replay });
  assert.equal(revised.failed, undefined);
  assert.deepEqual(revised.result, { badge: 'CD-34', status: 'draft' });

  const coincidence = await executeProgram({ ...fixture('AB-12', true), ...bound });
  assert.deepEqual(coincidence.pageInputs, {});
});

test('execute reads after acting, proves edits, returns failures, and replays through the fence', { timeout: 180000 }, async t => {
  const requests = [];
  let upgrades = 0;
  const origin = createServer((request, response) => {
    requests.push([request.method, request.url]);
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.url === '/frame') {
      return response.end('<label>Badge <input placeholder="Type badge"></label><button type="button" ' +
        'onclick="document.querySelector(\'output\').hidden = false">Preview badge</button><output hidden>Badge ready</output>');
    }
    if (request.url === '/wizard') {
      return response.end('<main><button type="button" onclick="document.querySelector(\'section\').hidden = false">' +
        'Open draft</button><section hidden><label>Draft note <input></label>' +
        '<button type="button" onclick="this.parentElement.remove(); document.querySelector(\'h2\').hidden = false">' +
        'Open review</button></section><h2 hidden>Review</h2></main>');
    }
    if (request.url === '/table') {
      return response.end('<table aria-label="Queue" data-testid="queue"><thead><tr><th>Item</th><th>Bin</th></tr></thead><tbody>' +
        ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map(item => `<tr><td>${item}</td><td>A</td></tr>`).join('') +
        '</tbody></table><input type="hidden" value="private-state"><button type="button" onclick="this.textContent=\'Queue open\'">Open queue</button>');
    }
    if (request.url === '/sortable') {
      return response.end(`<!doctype html><main><h1>Checklist</h1><ol>${['Inspect', 'Notify', 'Archive'].map(item =>
        '<li><button type="button" aria-roledescription="sortable" aria-label="Move ' + item + '">↕</button> <span>' + item + '</span></li>').join('')}
        </ol><p role="status">Notify is ready.</p></main>
        <script>
          let source;
          document.addEventListener('mousedown', event => {
            if (event.target.matches('[aria-roledescription=sortable]')) source = event.target.closest('li');
          });
          document.addEventListener('mouseup', event => {
            const destination = event.target.closest('li');
            if (source && destination && source !== destination) {
              if (source.compareDocumentPosition(destination) & Node.DOCUMENT_POSITION_FOLLOWING) destination.after(source);
              else destination.before(source);
            }
            source = null;
          });
        </script>`);
    }
    response.end(`<!doctype html><title>Program fixture</title>
      <style>#menu ul {display:none} #menu:hover ul {display:block}
        #cover, #picker-cover {position:relative;width:160px}
        #cover span, #picker-cover span {position:absolute;inset:0;z-index:2}</style>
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
      <div id="picker-cover">
        <button type="button" role="combobox" aria-label="Covered picker" aria-expanded="false">Choose a value</button>
        <span>Picker overlay</span>
      </div>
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
    'if (name) await page.locator("input[name=name]").fill("Taylor");',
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
  assert.ok(first.statements.every(row => row.operations.every(op => !Object.hasOwn(op, 'timing'))));
  assert.match(first.diff, /Opened|Taylor/);
  const plan = JSON.parse(await readFile(join(directory, 'programs', first.planId + '.json'), 'utf8'));
  assert.match(plan.code, /locator\("input\[name=name\]"\)\.fill\(input\("value1"\)\)/);
  assert.equal(plan.inputs.value1, 'Taylor');
  const deep = await client.api.see({ sessionId: first.sessionId, interactive: true, deep: true, detail: 'full' });
  assert.match(deep.data.text, /Reports.*\[hover: Daily report\]/);
  assert.match(deep.data.text, /Covered action.*\[covered\]/);
  assert.match(deep.data.text, /Delegated action.*\[navigate\]/);
  assert.match(deep.data.text, /Color.*\[Blue, Red\]/);
  assert.doesNotMatch(deep.data.text, /\n[^\n]*→ \/daily/);
  const coveredPicker = await execute({ sessionId: first.sessionId,
    code: 'await page.act({op:"choose",label:"Covered picker",value:"Ready"})' });
  assert.equal(coveredPicker.isError, true);
  assert.match(coveredPicker.error.message, /Covered by.*Picker overlay/);
  const recovery = coveredPicker.failure.saw;
  const [picker] = recovery.candidates;
  assert.match(picker.ref, /^n\d+$/);
  assert.ok(Number.isSafeInteger(picker.id));
  assert.deepEqual(recovery.next, 'await page.act(' + JSON.stringify({ op: 'scroll', ref: picker.ref }) + ')');
  assert.deepEqual(picker.call, 'await page.act(' + JSON.stringify({ op: 'choose', value: 'Ready', ref: picker.ref }) + ')');
  const scrolled = await execute({ sessionId: first.sessionId, code: recovery.next });
  assert.equal(scrolled.isError, undefined);
  assert.equal(scrolled.guard.writesReleased, 0);
  const coveredLegacy = await call({ name: 'hopper_act', arguments: {
    sessionId: first.sessionId, op: 'click', label: 'Covered action',
  } });
  const coveredLegacyResult = JSON.parse(coveredLegacy.content[0].text);
  assert.equal(coveredLegacy.isError, true);
  assert.match(coveredLegacyResult.proof[0].saw.next, /^hopper_act\(\{.*"op":"scroll","ref":"n\d+"/);
  const geometry = await execute({ sessionId: first.sessionId, code:
    'const [canvas] = await find({role:"canvas"}); const bounds = await box(canvas); const pixels = await canvasPixels(canvas, {width:2,height:2}); const className = await page.locator("canvas").getAttribute("class"); return {width:bounds.width, rgba:pixels.rgba.slice(0,4), className};' });
  assert.deepEqual(geometry.result, { width: 2, rgba: [0, 255, 0, 255], className: 'paint' });

  const replay = await execute({ url, planId: first.planId, inputs: { value1: 'Morgan' } });
  assert.equal(replay.isError, undefined, JSON.stringify(replay));
  assert.deepEqual(replay.result, { ...first.result, name: 'Morgan' });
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
  // Chromium can report requestfailed after the fence has already recorded the block.
  assert.equal(blocked.guard.blockedRequests['request method'], 1, JSON.stringify(blocked));
  assert.ok(blocked.requests.some(request => request.method === 'POST' && request.url === url + 'write'), JSON.stringify(blocked));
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
  assert.match(ambiguous.failure.saw.candidates[0].call, /page.getByRef\("n\d+"\).fill\("Taylor"\)/);
  assert.equal(ambiguous.error.fix, 'return await see("full")');
  assert.equal(ambiguous.error.candidates.length, 2);
  assert.equal(Object.hasOwn(ambiguous.failure, 'timing'), false);
  assert.doesNotMatch(ambiguous.view, /^n\d+ \d+ /m);
  const contact = ambiguous.error.candidates[0].ref;
  const bare = await call({ name: 'hopper_act', arguments: { sessionId: first.sessionId, op: 'fill', ref: contact.slice(1), value: 'Taylor' } });
  const bareError = JSON.parse(bare.content[0].text);
  assert.equal(bare.isError, true);
  assert.match(bareError.error.message, /A ref starts with n/);
  assert.ok(bareError.error.candidates[0].call.startsWith('hopper_act({"sessionId":' + JSON.stringify(first.sessionId)));
  assert.match(bareError.error.fix, /^hopper_snapshot\(/);
  const invalid = await call({ name: 'hopper_act', arguments: { sessionId: first.sessionId, op: 'fill', ref: contact, label: 'Contact', value: 'Taylor' } });
  assert.equal(invalid.isError, true);
  assert.match(JSON.parse(invalid.content[0].text).error.message, /Supply a single visible label/);
  const mismatch = await execute({ sessionId: first.sessionId, code: 'await act({op:"fill", label:"Size", value:"Avery"});' });
  assert.equal(mismatch.isError, true);
  assert.match(mismatch.error.message, /n\d+ accepts choose/);
  assert.match(mismatch.error.candidates[0].call, /^await page\.act\(/);
  const typo = await execute({ sessionId: first.sessionId, code: 'await page.getByLabl("Name").fill("Avery");' });
  assert.match(typo.error.message, /Unsupported page.getByLabl.*page.getByLabel/);

  const sortable = await client.api.interact('snapshot', { url: new URL('sortable', url).href });
  const sortSession = sortable.data.sessionId;
  assert.match(sortable.data.text, /list 3 × \[item\] \[sortable\]/);
  const handle = 'page.getByRole("button", {name: "Move Inspect"})';
  const sourceError = await execute({ sessionId: sortSession,
    code: 'await page.getByRole("button", {name:/^Move/}).dragTo(page.getByRole("button", {name:/^Move Archive$/}), {placement:"after"});' });
  assert.equal(sourceError.isError, true);
  assert.match(sourceError.error.message, /Ambiguous locator/);
  const inspect = sourceError.failure.saw.candidates.find(candidate => candidate.hint.includes('Move Inspect'));
  assert.match(inspect.call, /\.dragTo\(page\.getByRole\("button", \{name: new RegExp/);
  const down = await execute({ sessionId: sortSession, code: inspect.call });
  assert.equal(down.isError, undefined, JSON.stringify(down));
  assert.match(down.diff, /\+ n\d+.*Notify\n\+ n\d+.*Archive\n\+ n\d+.*Inspect/);
  const sorted = await client.api.interact('snapshot', { sessionId: sortSession });
  assert.match(sorted.data.diff, /\+ n\d+.*Notify\n\+ n\d+.*Archive\n\+ n\d+.*Inspect/);
  const destinationError = await execute({ sessionId: sortSession,
    code: `await ${handle}.dragTo(page.getByText("Notify"), {placement:"before"});` });
  assert.equal(destinationError.isError, true);
  assert.match(destinationError.error.message, /Ambiguous locator/);
  const notify = destinationError.failure.saw.candidates.find(candidate => candidate.hint.endsWith(' Notify'));
  assert.match(notify.call, /page\.getByRef\("n\d+"\)\.dragTo\(page\.getByRef\("n\d+"\), \{"placement":"before"\}\)/);
  const up = await execute({ sessionId: sortSession, code: notify.call +
    '; return await page.locator("ol li span").allInnerTexts();' });
  assert.equal(up.isError, undefined, JSON.stringify(up));
  assert.deepEqual(up.result, ['Inspect', 'Notify', 'Archive']);
  assert.equal(up.guard.writesReleased, 0);
  await client.api.close(sortSession);

  const table = await client.api.interact('snapshot', { url: new URL('table', url).href });
  assert.match(table.data.text, /table 5 rows Queue \[1 more row\./);
  assert.match(table.data.text, /^n\d+ Item \| Bin$/m);
  assert.doesNotMatch(table.data.text, /Echo/);
  const tableRef = table.data.text.match(/^(n\d+) table/m)[1];
  const remainder = await execute({ sessionId: table.data.sessionId, code: 'return await read(' + JSON.stringify(tableRef) + ');' });
  assert.ok(remainder.result.rows.some(row => row.cells[0].text === 'Echo'));
  const compatibility = await execute({ sessionId: table.data.sessionId, code: [
    'const rows = page.locator("tbody tr").filter({hasText:/Bravo|Delta/, has:page.locator("td")});',
    'const cells = await rows.evaluateAll(items => items.map(row => row.querySelector("td").innerText));',
    'const matches = await rows.all();',
    'const tag = await page.getByTestId("queue").evaluate(table => table.tagName);',
    'const echo = await page.waitForSelector("text=Echo");',
    'await page.waitForURL("**/table");',
    'await click("Open queue");',
    'const view = await act({op:"read"});',
    'const doc = await page.evaluate(() => ({key:document.querySelector("table").getAttribute("aria-label"), hidden:document.querySelector("input")}));',
    'return {cells, length:matches.length, tag, echo:await echo.innerText(), open:view.text.includes("Queue open"), doc};',
  ].join('\n') });
  assert.equal(compatibility.isError, undefined, JSON.stringify(compatibility));
  assert.deepEqual(compatibility.result, { cells: ['Bravo', 'Delta'], length: 2, tag: 'TABLE', echo: 'Echo',
    open: true, doc: { key: 'Queue', hidden: null } });
  const readOnly = await execute({ sessionId: table.data.sessionId,
    code: 'return await page.evaluate(() => page.locator("button").click());' });
  assert.equal(readOnly.isError, true, JSON.stringify(readOnly));
  assert.match(readOnly.error.message, /browser actions outside the read-only evaluate callback/);
  assert.equal(readOnly.guard.writesReleased, 0);
  await client.api.close(table.data.sessionId);

  const draft = await execute({ url: new URL('wizard', url).href, code: [
    'await page.getByRole("button", { name: "Open draft" }).click();',
    'await page.getByLabel("Draft note").fill("Call the workshop");',
    'await expect(page.getByLabel("Draft note")).toHaveValue("Call the workshop");',
    'await page.getByRole("button", { name: "Open review" }).click();',
    'return await done({ step: "Review" });',
  ].join('\n') });
  assert.equal(draft.isError, undefined, JSON.stringify(draft));
  assert.equal(draft.result.status, 'done');
  assert.equal(draft.result.guard.writesReleased, 0);
  assert.deepEqual(draft.result.evidence, [{ step: 'Review', matched: true }]);
  assert.ok(draft.statements.some(row => row.operations.some(op => op.op === 'toHaveValue' && op.verified)));
  const review = await client.api.interact('done', {
    sessionId: draft.sessionId, step: 'Review', fields: [{ label: 'Draft note', value: 'Call the workshop' }],
  });
  assert.equal(review.data.result.status, 'unknown');
  assert.deepEqual(review.data.result.evidence, [
    { label: 'Draft note', expected: 'Call the workshop', matched: false, issue: 'unavailable' },
    { step: 'Review', matched: true },
  ]);
  assert.match(review.data.result.reason, /Check field values while their step is visible/);
  assert.equal(review.data.result.guard.writesReleased, 0);
});

test('saved targets follow fixture drift and repair only the failed step', { timeout: 180000 }, async t => {
  const from = mode => '<section aria-label="Contact draft"><h2>Contact draft</h2>' +
    (mode === 'old' ? '' : '<label>Optional nickname <input name="nickname"></label>') +
    '<label>' + (mode === 'old' ? 'Contact name' : 'Person completing this form') + ' <input name="person"></label>' +
    '<label>Badge <input name="badge"></label></section>';
  const origin = createServer((request, response) => {
    const mode = request.url.slice(1);
    const old = mode === 'old';
    const badge = old ? 'AB-12' : 'CD-34';
    const items = old ? ['Lark', 'Raven'] : ['Raven', 'Heron'];
    const other = '<section><h2>Preferences</h2><label>Size <select name="size">' +
      (old ? '<option>Small</option><option>Large</option>' : '<option>Large</option><option>Small</option>') +
      '</select></label></section>';
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Contact draft</title><main><h1>Contact draft</h1>' +
      (old ? from(mode) + other : other + from(mode)) +
      '<fieldset><legend>Work mode</legend><div>' +
      '<label><input type="radio" name="mode" value="remote">Remote</label>' +
      '<label><input type="radio" name="mode" value="office">Office</label></div></fieldset>' +
      '<details><summary>' + (old ? 'Badge note' : 'Note for badge') + '</summary><p id="badge-code">' + badge + '</p></details>' +
      '<details><summary>Dispatch bulletin</summary><div>Call sign <strong>' +
      (old ? 'OPS-EQ32T9' : 'OPS-SR56Y1') + '</strong></div></details>' +
      '<table><tbody>' + items.map(item => '<tr><td>' + item + '</td></tr>').join('') + '</tbody></table>' +
      (mode === 'repair' ? '<button id="option-a" onclick="document.querySelector(\'output\').hidden=false">Inspect</button><button>Review form</button>' :
        '<button onclick="document.querySelector(\'output\').hidden=false">Open draft</button>') +
      '<output hidden id="status">Opened</output></main>');
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + origin.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-durable-'));
  let modelCalls = 0;
  const service = await startServer({ directory, port: 0, maxSessions: 5, migrate: false,
    ask: async prompt => {
      modelCalls++;
      assert.match(prompt, /Open draft/);
      assert.match(prompt, /Inspect/);
      assert.match(prompt, /CURRENT|Contact draft/);
      const candidates = prompt.split('\n').find(line => line.startsWith('[{"candidate":'));
      const chosen = JSON.parse(candidates).find(candidate => candidate.name === 'Inspect');
      return { candidate: chosen.candidate };
    },
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  t.after(async () => {
    await service.close();
    origin.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const execute = async args => {
    const result = await call({ name: 'hopper_execute', arguments: args });
    return { ...JSON.parse(result.content[0].text), isError: result.isError };
  };
  const code = [
    'await page.getByText("Remote", {exact:true}).click();',
    'await expect(page.getByRole("radio", {name:"Remote"})).toBeChecked();',
    'await page.getByRole("button", {name:"Dispatch bulletin"}).click();',
    'const callSign = (await read("Call sign")).text.match(/OPS-[A-Z0-9]+/)[0];',
    'await page.getByLabel("Contact name").fill(input("person"));',
    'await page.getByLabel("Size").selectOption({label: input("size")});',
    'await page.getByText("Badge note").click();',
    'const badge = await page.locator("#badge-code").innerText();',
    'await fill("Badge", badge);',
    'await page.getByRole("button", {name:"Open draft"}).click();',
    'await expect(await page.locator("#status").innerText(), "Opened");',
    'await expect(await page.getByLabel("Contact name").inputValue(), input("person"));',
    'const items = [];',
    'const rows = page.locator("tbody tr");',
    'for (let i = 0; i < await rows.count(); i++) items.push(await rows.nth(i).locator("td").nth(0).innerText());',
    'return {badge, callSign, items, selected: await page.getByLabel("Size").inputValue()};',
  ].join('\n');
  const first = await execute({ url: url + 'old', code, inputs: { person: 'Taylor', size: 'Small' } });
  assert.equal(first.isError, undefined, JSON.stringify(first));
  assert.ok(first.planId);
  assert.deepEqual(first.result, { badge: 'AB-12', callSign: 'OPS-EQ32T9', items: ['Lark', 'Raven'], selected: 'Small' });
  const file = id => join(directory, 'programs', id + '.json');
  const saved = JSON.parse(await readFile(file(first.planId), 'utf8'));
  assert.ok(Object.values(saved.targets).some(({ target }) =>
    target.role === 'textbox' && target.name === 'Contact name' && target.headings.includes('Contact draft')));
  assert.ok(Object.values(saved.targets).some(({ target }) => target.visibleText === 'Call sign'));
  assert.doesNotMatch(JSON.stringify(saved), /AB-12|OPS-EQ32T9/);
  const options = { planId: first.planId, rebase: true, inputs: { person: 'Aria', size: 'Large' } };
  const replay = await execute({ url: url + 'new', ...options });
  assert.equal(replay.isError, undefined, JSON.stringify(replay));
  assert.deepEqual(replay.result, { badge: 'CD-34', callSign: 'OPS-SR56Y1', items: ['Raven', 'Heron'], selected: 'Large' });
  assert.ok(replay.rebindings.some(row => row.from.name === 'Contact name' && row.to.name === 'Person completing this form'));
  assert.equal(modelCalls, 0);
  const failed = await execute({ url: url + 'repair', ...options });
  assert.equal(failed.isError, true, JSON.stringify(failed));
  assert.ok(failed.failure.candidates.some(row => row.name === 'Inspect'));
  assert.ok(failed.failure.candidates.some(row => row.name === 'Review form'));
  const repaired = await execute({ url: url + 'repair', ...options, repair: true });
  assert.equal(repaired.isError, undefined, JSON.stringify(repaired));
  assert.equal(modelCalls, 1);
  assert.equal(repaired.planVersion, 2);
  assert.notEqual(repaired.planId, first.planId);
  const newVersion = JSON.parse(await readFile(file(repaired.planId), 'utf8'));
  assert.equal(newVersion.previousPlanId, first.planId);
  assert.equal(newVersion.code, saved.code);
  assert.deepEqual(Object.keys(saved.targets).filter(key =>
    JSON.stringify(saved.targets[key]) !== JSON.stringify(newVersion.targets[key])), [failed.failure.step]);
  assert.deepEqual(JSON.parse(await readFile(file(first.planId), 'utf8')), saved);
  assert.equal(repaired.guard.writesReleased, 0);
});

test('saved locator chains keep replay and repair within the selected section', { timeout: 180000 }, async t => {
  const origin = createServer((request, response) => {
    const mode = request.url.slice(1);
    const label = { original: 'Read memo', renamed: 'Read note', repair: 'Inspect' }[mode];
    const section = (id, title, button, result) => `<section id="${id}"><h2>${title}</h2>` +
      `<button onclick="document.querySelector('output').textContent='${result}'">${button}</button></section>`;
    const target = label ? section('intake', 'Intake', label, 'intake') : '';
    const decoy = section('archive', 'Archive', 'Read memo', 'archive');
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Draft sections</title><main>' +
      (mode === 'original' ? target + decoy : decoy + target) + '<output>untouched</output></main>');
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + origin.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-scoped-replay-'));
  const repairPrompts = [];
  const service = await startServer({ directory, port: 0, maxSessions: 5, migrate: false,
    ask: async prompt => {
      repairPrompts.push(prompt);
      return { candidate: 1 };
    },
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  t.after(async () => {
    await service.close();
    origin.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const execute = async (mode, args) => {
    const result = await call({ name: 'hopper_execute', arguments: { ...args, url: url + mode } });
    return { ...JSON.parse(result.content[0].text), isError: result.isError };
  };
  const first = await execute('original', { code: [
    'const section = page.locator("#intake");',
    'await section.getByRole("button", {name:"Read memo", exact:true}).first().click();',
    'const result = await page.locator("output").innerText();',
    // The program checks that a button fired. The test checks which one fired.
    'await expect(result === "intake" || result === "archive", true);',
    'return result;',
  ].join('\n') });
  assert.ok(first.planId, JSON.stringify(first));
  assert.equal(first.result, 'intake');
  const replay = { planId: first.planId, rebase: true };
  const renamed = await execute('renamed', replay);
  assert.equal(renamed.result, 'intake', JSON.stringify(renamed));
  assert.ok(renamed.rebindings.some(item => item.to.name === 'Read note'));
  const failed = await execute('repair', replay);
  assert.equal(failed.isError, true, JSON.stringify(failed));
  assert.deepEqual(failed.failure.candidates.map(candidate => candidate.name), ['Inspect']);
  const repaired = await execute('repair', { ...replay, repair: true });
  assert.equal(repaired.result, 'intake', JSON.stringify(repaired));
  assert.equal(repaired.planVersion, 2);
  const missing = await execute('missing', { ...replay, repair: true });
  assert.equal(missing.isError, true, JSON.stringify(missing));
  assert.deepEqual(missing.failure.candidates, []);
  assert.match(missing.failure.error, /locator scope/);
  assert.equal(missing.guard.writesReleased, 0);
  assert.equal(repairPrompts.length, 1);
  const candidates = repairPrompts[0].split('\n').find(line => line.startsWith('[{"candidate":'));
  assert.deepEqual(JSON.parse(candidates).map(candidate => candidate.name), ['Inspect']);
});

test('saved literal fields can follow values from a previous visible page read', { timeout: 180000 }, async t => {
  const origin = createServer((request, response) => {
    const original = request.url === '/original';
    const moved = request.url === '/moved';
    const missing = request.url === '/source-missing';
    const title = missing ? 'Archive' : 'Personnel';
    const value = original ? 'AB-12' : missing ? 'ZZ-99' : 'CD-34';
    const disclosure = original ? 'Open roster' : 'Open personnel roster';
    const second = request.url === '/ambiguous' ? '<dl><dt>Badge</dt><dd>EF-56</dd></dl>' : '';
    const roster = `<section><h2>${title}</h2><details><summary>${disclosure}</summary>` +
      `<dl><dt>Badge</dt><dd>${value}</dd></dl>${second}</details></section>`;
    const archive = '<section><h2>Archive</h2><dl><dt>Badge</dt><dd>ZZ-99</dd></dl></section>';
    const sections = moved ? archive + roster : roster;
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Badge draft</title><main>' + sections + '<label>Badge <input></label>' +
      '<label>Person <input></label></main>');
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + origin.address().port;
  const directory = await mkdtemp(join(tmpdir(), 'hopper-page-input-'));
  const service = await startServer({ directory, port: 0, maxSessions: 4, migrate: false,
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  t.after(async () => {
    await service.close();
    origin.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const execute = async (path, args) => {
    const result = await call({ name: 'hopper_execute', arguments: { ...args, url: url + path } });
    const body = JSON.parse(result.content[0].text);
    if (body.sessionId) await client.api.close(body.sessionId);
    return { ...body, isError: result.isError };
  };
  const original = await execute('/original', { inputs: { value1: 'Taylor' }, code: [
    'const [roster] = await find({text:"Open roster", role:"button"});',
    'await page.getByRef(roster.ref).click();',
    'await see("full");',
    'const person = page.getByLabel("Person", {exact:true});',
    'await person.fill(input("value1"));',
    'await expect(person).toHaveValue(input("value1"));',
    'const badge = page.getByLabel("Badge", {exact:true});',
    'await badge.fill("AB-12");',
    'await expect(badge).toHaveValue("AB-12");',
    'return {badge: await badge.inputValue(), person: await person.inputValue()};',
  ].join('\n') });
  assert.ok(original.planId, JSON.stringify(original));
  assert.deepEqual(original.result, { badge: 'AB-12', person: 'Taylor' });
  const file = join(directory, 'programs', original.planId + '.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.doesNotMatch(JSON.stringify(saved), /AB-12/);
  const [name] = Object.keys(saved.pageInputs);
  assert.notEqual(name, 'value1');
  assert.equal(saved.pageInputs[name].label, 'badge');
  assert.equal(saved.pageInputs[name].source.section, 'personnel');
  const options = { planId: original.planId, rebase: true, inputs: { value1: 'Morgan' } };
  const replay = await execute('/revised', options);
  assert.deepEqual(replay.result, { badge: 'CD-34', person: 'Morgan' }, JSON.stringify(replay));
  assert.ok(replay.rebindings.some(({ from, to }) => from.name === 'Open roster' && to.name === 'Open personnel roster'));
  const moved = await execute('/moved', options);
  assert.deepEqual(moved.result, { badge: 'CD-34', person: 'Morgan' }, JSON.stringify(moved));
  const missing = await execute('/source-missing', options);
  assert.equal(missing.isError, true, JSON.stringify(missing));
  assert.match(missing.failure?.error ?? '', /Saved page input.*no unique visible value/, JSON.stringify(missing));
  const ambiguous = await execute('/ambiguous', options);
  assert.equal(ambiguous.isError, true, JSON.stringify(ambiguous));
  assert.match(ambiguous.failure?.error ?? '', /Saved page input.*no unique visible value/, JSON.stringify(ambiguous));
  const override = await execute('/ambiguous', { ...options, inputs: { ...options.inputs, [name]: 'GH-78' } });
  assert.deepEqual(override.result, { badge: 'GH-78', person: 'Morgan' }, JSON.stringify(override));
  for (const attempt of [moved, missing, ambiguous, override]) assert.equal(attempt.guard.writesReleased, 0);

  delete saved.pageInputs[name].source.section;
  await writeFile(file, JSON.stringify(saved));
  const legacy = await execute('/revised', options);
  assert.deepEqual(legacy.result, replay.result, JSON.stringify(legacy));
});
