import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hopperToolCall } from '../cli/mcp.mjs';
import { connect } from '../cli/runtime.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { validateIntents } from '../server/engine.mjs';
import { readApprovedFile } from '../server/posting-files.mjs';

test('private file approval requires a basename and a private regular file', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-file-policy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const approved = join(directory, 'approved-files');
  await mkdir(approved, { mode: 0o700 });
  await writeFile(join(approved, 'draft notes.txt'), 'Synthetic note', { mode: 0o600 });
  await symlink('draft notes.txt', join(approved, 'link.txt'));
  const intent = { op: 'upload', id: 1, key: 'photo', value: 'draft notes.txt' };
  assert.doesNotThrow(() => validateIntents([intent], true));
  assert.throws(() => validateIntents([intent]));
  assert.throws(() => validateIntents([{ ...intent, value: '../draft notes.txt' }], true));
  assert.equal((await readApprovedFile(directory, intent.value)).toString(), 'Synthetic note');
  await assert.rejects(readApprovedFile(directory, 'link.txt'));
});

test('a launched browser selects a private approved file from a labeled drop zone', { timeout: 120000 }, async t => {
  const writes = [];
  const site = createServer((request, response) => {
    if (request.method !== 'GET') writes.push(request.url);
    response.writeHead(200, { 'content-type': 'text/html' }).end(`
      <section role="presentation" aria-label="Artwork">
        <input type="file" accept="text/plain" aria-label="Artwork">
        <output id="selected"></output>
        <output id="contents"></output>
      </section>
      <script>
        document.querySelector('input').addEventListener('change', async event => {
          const [file] = event.target.files;
          document.querySelector('#selected').textContent = file.name;
          document.querySelector('#contents').textContent = await file.text();
        });
      </script>
    `);
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + site.address().port + '/';
  const directory = await mkdtemp(join(tmpdir(), 'hopper-approved-file-'));
  t.after(async () => {
    site.close();
    await rm(directory, { recursive: true, force: true });
  });
  const approved = join(directory, 'approved-files');
  const filename = 'studio artwork.txt';
  const contents = 'Synthetic workshop layout';
  await mkdir(approved, { mode: 0o700 });
  await writeFile(join(approved, filename), contents, { mode: 0o600 });
  await symlink(filename, join(approved, 'link.txt'));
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

  const selection = await execute({ url, code: [
    'await page.getByLabel("Artwork").setInputFiles(' + JSON.stringify(filename) + ');',
    'await expect(page.locator("#selected")).toHaveText(' + JSON.stringify(filename) + ');',
    'await expect(page.locator("#contents")).toHaveText(' + JSON.stringify(contents) + ');',
  ].join('\n') });
  assert.equal(selection.isError, undefined, JSON.stringify(selection));
  assert.equal(selection.guard.writesReleased, 0);
  for (const name of ['missing.txt', 'link.txt', '/tmp/studio artwork.txt']) {
    const rejected = await execute({ sessionId: selection.sessionId,
      code: 'await page.getByLabel("Artwork").setInputFiles(' + JSON.stringify(name) + ');' });
    assert.equal(rejected.isError, true, JSON.stringify(rejected));
    assert.match(rejected.failure.error, /private approved-files directory/);
    assert.equal(rejected.guard.writesReleased, 0);
  }
  assert.deepEqual(writes, []);
});
