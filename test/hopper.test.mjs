import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createHopperClient, HopperError } from 'hopper';
import { createClient, FormCompilerError } from '../sdk/index.mjs';

const exec = promisify(execFile);

test('Hopper migrates default state and prefers the new environment variables', async t => {
  const state = await mkdtemp(join(tmpdir(), 'hopper-test-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const legacy = join(state, 'form-compiler');
  const current = join(state, 'hopper');
  await mkdir(legacy, { mode: 0o700 });
  await writeFile(join(legacy, 'token'), 'existing-token\n', { mode: 0o600 });
  await writeFile(join(legacy, 'cache-marker'), 'existing cache');

  const service = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ authorization: request.headers.authorization, path: request.url }));
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => service.close());
  const env = { ...process.env, XDG_STATE_HOME: state };
  for (const name of ['HOPPER_HOME', 'FC_HOME', 'HOPPER_URL', 'FC_URL']) delete env[name];
  const url = 'http://127.0.0.1:' + service.address().port;
  const run = (bin, overrides) => exec(process.execPath, ['cli/' + bin + '.mjs', 'runs'], {
    env: { ...env, ...overrides }, timeout: 10_000,
  });

  const migrated = await run('hopper', { HOPPER_URL: url });
  assert.deepEqual(JSON.parse(migrated.stdout), { authorization: 'Bearer existing-token', path: '/v1/runs?limit=50' });
  assert.equal(migrated.stderr, '');
  assert.equal(await readFile(join(current, 'cache-marker'), 'utf8'), 'existing cache');
  await assert.rejects(readFile(join(legacy, 'token')), { code: 'ENOENT' });

  await mkdir(legacy);
  await writeFile(join(legacy, 'token'), 'legacy-token');
  const alias = await run('fc', { FC_HOME: legacy, FC_URL: url });
  assert.equal(JSON.parse(alias.stdout).authorization, 'Bearer legacy-token');
  assert.match(alias.stderr, /fc command is deprecated\. Use hopper/);
  assert.match(alias.stderr, /FC_HOME is deprecated\. Use HOPPER_HOME/);
  assert.match(alias.stderr, /FC_URL is deprecated\. Use HOPPER_URL/);
  assert.equal((await run('hopper', { HOPPER_URL: url })).stdout, migrated.stdout);
  assert.equal(await readFile(join(legacy, 'token'), 'utf8'), 'legacy-token');

  const canonical = await run('hopper', { HOPPER_HOME: current, FC_HOME: legacy, HOPPER_URL: url, FC_URL: 'invalid' });
  assert.equal(canonical.stdout, migrated.stdout);
});

test('the Hopper package exports the SDK and preserves SDK import aliases', async () => {
  assert.equal(createHopperClient, createClient);
  assert.equal(HopperError, FormCompilerError);
  const client = createHopperClient({ fetch: async () => new Response(null, { status: 401 }) });
  await assert.rejects(client.health(), error => error instanceof HopperError &&
    error.name === 'HopperError' && error.message === 'Hopper HTTP 401');
});

test('robots admission honors Hopper rules and existing rules for the old name', async () => {
  const { robotsAdmission } = await import('../src/robots.mjs');
  const admit = robotsAdmission({ read: async (_url, options) => {
    assert.equal(options.headers['User-Agent'], 'Hopper');
    return new Response('User-agent: FormCompiler\nDisallow: /legacy\n\nUser-agent: Hopper\nDisallow: /new\nAllow: /legacy');
  } });
  await assert.rejects(admit('https://example.test/legacy'), /robots.txt disallows/);
  await assert.rejects(admit('https://example.test/new'), /robots.txt disallows/);
  await assert.doesNotReject(admit('https://example.test/public'));
});
