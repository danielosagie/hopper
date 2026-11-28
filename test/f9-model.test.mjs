import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocal } from '../src/model.mjs';

test('managed inference uses a private socket and a random in-memory API key', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-model-test-'));
  const previous = process.env.HOPPER_LLAMA_HOME;
  process.env.HOPPER_LLAMA_HOME = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.HOPPER_LLAMA_HOME;
    else process.env.HOPPER_LLAMA_HOME = previous;
    await rm(directory, { recursive: true, force: true });
  });
  const bin = join(directory, 'bin', 'llama-b12814');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'llama-server'), `#!/usr/bin/env node
const { createServer } = require('node:http');
const arg = name => process.argv[process.argv.indexOf(name) + 1];
const key = process.env.LLAMA_API_KEY;
if (!/^[a-f0-9]{64}$/.test(key) || !arg('--host').startsWith('/')) process.exit(2);
const server = createServer((req, res) => {
  const origin = arg('--cors-origins');
  if (req.headers.origin && req.headers.origin !== origin) {
    res.writeHead(403, {'Access-Control-Allow-Origin': origin});
    return res.end();
  }
  if (req.url === '/health') return res.end('{}');
  req.resume();
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer ' + key) {
      res.statusCode = 401;
      return res.end();
    }
    res.end(JSON.stringify({ choices: [{ message: { content: '{"ready":"yes"}' } }] }));
  });
});
server.listen(arg('--host'));
`, { mode: 0o700 });
  const logPath = join(directory, 'model.log');
  const runtime = await startLocal({ logPath });
  try {
    assert.equal(runtime.timing.error, undefined);
    assert.equal((await stat(join(runtime.socketPath, '..'))).mode & 0o777, 0o700);
    assert.equal((await stat(runtime.socketPath)).isSocket(), true);
    const inference = await runtime.ask('Synthetic request', { type: 'object' });
    assert.deepEqual(inference.bindings, { ready: 'yes' });
    const probe = headers => new Promise((resolve, reject) => {
      const req = request({ socketPath: runtime.socketPath, path: '/v1/chat/completions', method: 'POST', headers }, res => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, cors: res.headers['access-control-allow-origin'] }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal((await probe({})).status, 401);
    const browser = await probe({ Origin: 'https://example.com' });
    assert.equal(browser.status, 403);
    assert.notEqual(browser.cors, 'https://example.com');
    assert.doesNotMatch(await readFile(logPath, 'utf8'), /[a-f0-9]{64}/);
  } finally { await runtime.stop(); }
  await assert.rejects(() => stat(runtime.socketPath), { code: 'ENOENT' });
});
