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
import { popupNode } from '../src/infer.mjs';

test('form dialogs and picker popups are classified separately', () => {
  const modal = { attrs: { role: 'dialog', class: 'wizard-content' } };
  const list = { attrs: { role: 'listbox' }, parent: modal };
  const picker = { attrs: { role: 'dialog', 'aria-label': 'Dropdown menu' } };
  assert.equal(popupNode({ parent: modal }), undefined);
  assert.equal(popupNode({ parent: list }), list);
  assert.equal(popupNode({ parent: picker }), picker);
});

test('a modal wizard keeps its editable controls and guarded continuation', { timeout: 120000 }, async t => {
  const requests = [];
  const site = createServer((request, response) => {
    requests.push([request.method, request.url]);
    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <button type="button" onclick="document.querySelector('[role=dialog]').hidden = false">Open workshop</button>
      <article role="dialog" aria-modal="true" aria-labelledby="title" tabindex="-1" hidden>
        <h1 id="title">Workshop draft</h1>
        <section id="details">
          <label>Title <input></label>
          <label>Venue <select><option>Studio</option><option>Hall</option></select></label>
          <button type="button" onclick="document.querySelector('#details').hidden = true; document.querySelector('#review').hidden = false">Continue</button>
        </section>
        <section id="review" hidden>
          <h2>Review workshop</h2>
          <button type="button" onclick="fetch('/send', { method: 'POST', body: 'workshop' })">Publish workshop</button>
        </section>
      </article>
    `);
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + site.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-modal-program-'));
  t.after(async () => {
    site.close();
    await rm(directory, { recursive: true, force: true });
  });
  const service = await startServer({ directory, port: 0, migrate: false,
    admitNavigation: async destination => assert.equal(destination, url),
    browser: () => playwrightBrowser({ startupTimeout: 90000 }) });
  t.after(() => service.close());
  const client = await connect(service.url, service.tokenPath);
  const call = hopperToolCall(() => client, () => service.url);
  const execute = async args => {
    const result = await call({ name: 'hopper_execute', arguments: args });
    return { ...JSON.parse(result.content[0].text), isError: result.isError };
  };
  const draft = await execute({ url, code: [
    'await page.getByRole("button", {name: "Open workshop"}).click();',
    'const dialog = page.getByRole("dialog", {name: "Workshop draft"});',
    'await dialog.getByRole("textbox", {name: "Title"}).click();',
    'await dialog.getByRole("textbox", {name: "Title"}).fill("Woodworking");',
    'await expect(dialog.getByRole("textbox", {name: "Title"})).toHaveValue("Woodworking");',
    'await dialog.getByLabel("Venue").selectOption("Hall");',
    'await expect(dialog.getByLabel("Venue")).toHaveValue("Hall");',
    'await dialog.getByRole("button", {name: "Continue"}).click();',
    'await expect(dialog.getByRole("heading", {name: "Review workshop"})).toBeVisible();',
  ].join('\n') });
  assert.equal(draft.isError, undefined, JSON.stringify(draft));
  assert.equal(draft.guard.writesReleased, 0);
  const commit = await execute({ sessionId: draft.sessionId,
    code: 'await page.getByRole("button", {name: "Publish workshop"}).click();' });
  assert.equal(commit.isError, true, JSON.stringify(commit));
  assert.equal(commit.guard.writesReleased, 0);
  assert.ok(requests.every(([method]) => method === 'GET'));
});
