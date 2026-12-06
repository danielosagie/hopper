import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createBrowserShell } from '../cli/browser-shell.mjs';
import { serveBrowserShell } from '../cli/browser-shell-transport.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../cli/hopper.mjs', import.meta.url));

test('separate CLI processes use the same session and return action receipts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-shell-test-'));
  const socket = join(directory, 'hopper.sock');
  let value = '';
  let generation = 0;
  const api = {
    async see({ sessionId, url }) {
      assert.equal(sessionId ?? url, sessionId ? 'example' : 'http://127.0.0.1:8765/fixture');
      const ref = generation ? 'n43' : 'n42';
      return { ok: true, data: { sessionId: 'example', text: ref + ' 1 text Name' }, proof: [{ safetyVerified: true }] };
    },
    async interact(verb, { sessionId, op, ref, value: asked, code }) {
      assert.equal(sessionId, 'example');
      if (verb === 'execute') {
        assert.equal(code, 'return await read(1);');
        return { ok: true, data: { diff: '', result: { value } }, proof: [] };
      }
      if (op === 'fill' && ref === 'n42') {
        if (generation++) return { ok: false, error: { message: 'Target is unavailable. Refresh the page view.' }, proof: [] };
        value = asked;
        return { ok: true, data: { diff: '+ n42 1 text Name = ' + value },
          proof: [{ op, ref, verified: true, onPage: value }] };
      }
      if (op === 'check') {
        return { ok: true, data: { diff: '' }, proof: [{ op, ref, verified: true, error: 'Error: form unavailable' }] };
      }
      assert.equal(op, 'read');
      return { ok: true, data: { diff: '', guard: { safetyVerified: true } }, proof: [] };
    },
    async close(sessionId) { assert.equal(sessionId, 'example'); },
  };
  const stop = await serveBrowserShell(socket, createBrowserShell(api, { singleStep: true }));
  t.after(async () => { await stop(); await rm(directory, { recursive: true }); });
  const call = (...args) => {
    const result = run(process.execPath, [cli, ...args], {
      env: { ...process.env, HOPPER_SHELL_SOCKET: socket },
    });
    result.child.stdin.end();
    return result;
  };
  assert.match((await call('open', 'http://127.0.0.1:8765/fixture')).stdout, /n42 1 text Name/);
  assert.match((await call('snapshot')).stdout, /n42 1 text Name/);
  const filled = await call('fill', 'n42', "Taylor's sample");
  assert.match(filled.stdout, /"verified":true/);
  assert.match(filled.stdout, /\+ n42 1 text Name = Taylor's sample/);
  assert.match((await call('read', '1')).stdout, /"value":"Taylor's sample"/);
  assert.match((await call('done', 'Name entered')).stdout, /Summary: Name entered/);
  await assert.rejects(call('fill', 'n42', 'Updated sample'), error => {
    assert.match(error.stderr, /Candidates:\nn43 1 text Name/);
    assert.match(error.stderr, /Next: hopper (?:snapshot|read n43|fill n43)/);
    return true;
  });
  await assert.rejects(call('check', 'n43'), error => {
    assert.match(error.stderr, /form unavailable/);
    assert.match(error.stderr, /Next: hopper read n43/);
    return true;
  });
  await assert.rejects(call('exec'), error => error.stderr.includes('single-step commands'));
});
