import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHopper } from '../sdk/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';

test('typed intents and programs edit fields revealed inside an iframe', { timeout: 180000 }, async t => {
  const origin = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/editor') {
      response.end(`<button type="button" onclick="document.querySelector('section').hidden = false">Open request</button>
        <section hidden><label>Routing code <input></label><label>Priority <select>
        <option>Normal</option><option>High</option></select></label></section>`);
    } else {
      response.end(`<form><label>Search <input type="search"></label></form>
        <iframe title="Request editor" src="/editor"></iframe>`);
    }
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${origin.address().port}/`;
  const directory = await mkdtemp(join(tmpdir(), 'hopper-iframe-intents-'));
  let service;
  t.after(async () => {
    await service?.close();
    await new Promise(resolve => origin.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  service = await startServer({ directory, port: 0, migrate: false,
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  const token = (await readFile(service.tokenPath, 'utf8')).trim();
  const client = createHopper({ baseUrl: service.url, token });
  const opened = await client.see({ url, interactive: true });
  assert.equal(opened.ok, true, JSON.stringify(opened.error));
  assert.equal(opened.data.gate, 'form unavailable');
  const sessionId = opened.data.sessionId;

  const clicked = await client.interact('execute', { sessionId, code: `
    await page.frameLocator('iframe').getByRole('button', { name: 'Open request' }).click();
  ` });
  assert.equal(clicked.ok, true, JSON.stringify(clicked.error));
  const { data } = await client.see({ sessionId });
  const code = data.json.find(field => field.label === 'Routing code' && field.visible);
  assert.ok(code);
  const missing = await client.act(sessionId, [{ op: 'fill', id: code.id + 1000, value: 'Unused' }]);
  assert.equal(missing.ok, false);
  assert.equal(missing.proof[0].verified, false);
  assert.match(missing.error.message, /available field/);
  const edited = await client.act(sessionId, [{ op: 'fill', id: code.id, value: 'R-52' }]);
  assert.equal(edited.ok, true, JSON.stringify(edited.proof));
  assert.equal(edited.proof[0].verified, true);
  assert.equal(edited.proof[0].onPage, 'R-52');

  const program = await client.interact('execute', { sessionId, code: `
    const editor = page.frameLocator('iframe');
    await editor.getByLabel('Priority').selectOption({ label: 'High' });
    return { routing: await editor.getByLabel('Routing code').inputValue(),
      priority: await editor.getByLabel('Priority').inputValue() };
  ` });
  assert.equal(program.ok, true, JSON.stringify(program.error));
  assert.equal(program.proof.find(row => row.op === 'choose')?.verified, true);
  assert.deepEqual(program.data.result, { routing: 'R-52', priority: 'High' });
  assert.equal(program.data.guard.writesReleased, 0);
});
