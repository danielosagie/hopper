import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const docs = ['README.md', ...((await readdir(join(root, 'docs'))).filter(file => file.endsWith('.md')).map(file => 'docs/' + file))];
const examples = new Map([
  ['attach-tab.mjs', /"attachedTabStayedOpen": true/],
  ['canvas-action.mjs', /"text":"Marker opened"/],
  ['claude-mcp.mjs', /"price":45/],
  ['extract-product.mjs', /"price": 45/],
  ['fill-dry.mjs', /"verified": true/],
  ['long-apply.mjs', /"controls": \[[^\]]+Submit application[^\]]+Submit application/s],
  ['map-leads.mjs', /Juniper Cycles.*Peachtree Bike Repair/s],
  ['multi-step.mjs', /"label": "Submit application"/],
  ['navigate-jobs.mjs', /"toUrl": "https:\/\/jobs.lever.co\/[^"]+\/apply"/],
  ['python-sdk.py', /"price": 45/],
]);

async function start(code, env, cleanup) {
  const service = spawn('bash', ['-euc', code], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = once(service, 'exit');
  const lines = createInterface({ input: service.stdout });
  const timer = setTimeout(() => service.kill('SIGTERM'), 120000);
  timer.unref();
  cleanup(async () => {
    clearTimeout(timer);
    service.kill('SIGTERM');
    await exit;
  });
  try {
    for await (const line of lines) {
      const url = /^Hopper is listening at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
      if (url) return url;
    }
    assert.fail('The service command exited before listening.');
  } finally {
    clearTimeout(timer);
    lines.close();
    service.stdout.resume();
  }
}

test('the API reference matches the TypeScript declarations', async () => {
  await exec(process.execPath, ['test/api-reference.mjs', '--check'], { cwd: root });
});

test('the Markdown code blocks, ten examples, and Python SDK work with offline fixtures', { timeout: 1_800_000 }, async t => {
  const work = await mkdtemp(join(tmpdir(), 'hopper-docs-test-'));
  let closeService;
  t.after(async () => {
    try { await closeService?.(); }
    finally { await rm(work, { recursive: true, force: true }); }
  });
  const env = {
    ...process.env,
    DISPLAY: '',
    HOPPER_HOME: join(work, 'state'),
    HOPPER_TOKEN_FILE: join(work, 'state', 'token'),
    HOPPER_URL: '',
    PYTHONPATH: join(root, 'sdk/python'),
    PYTHONDONTWRITEBYTECODE: '1',
    npm_config_prefix: join(work, 'npm'),
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    PATH: [join(work, 'npm', 'bin'), process.env.PATH].join(delimiter),
  };
  const commands = [];
  for (const file of docs) {
    const source = await readFile(join(root, file), 'utf8');
    const fences = [...source.matchAll(/^```([^\n]*)\n([\s\S]*?)^```[ \t]*$/gm)];
    assert.equal((source.match(/^```/gm) ?? []).length, fences.length * 2, file);
    for (const [, label, code] of fences) {
      if (label === 'bash setup') {
        await exec('bash', ['-n', '-c', code]);
        continue;
      }
      if (label === 'json' && file === 'README.md') {
        assert.doesNotThrow(() => JSON.parse(code));
        continue;
      }
      if (label === 'toml' && file === 'README.md') {
        assert.match(code, /^\[mcp_servers\.hopper\]\n/);
        continue;
      }
      if (file === 'docs/mcp.md' && label === 'js') {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        assert.doesNotThrow(() => new AsyncFunction('page', code));
        continue;
      }
      assert.match(label, /^bash(?: install| serve)?$/, file);
      commands.push({ file, label, code });
    }
  }
  assert.equal(commands.filter(({ label }) => label === 'bash install').length, 1);
  assert.equal(commands.filter(({ label }) => label === 'bash serve').length, 1);
  const attachment = commands.find(({ code }) => code.trim() === 'node examples/attach-tab.mjs');
  const ordered = [
    ...commands.filter(({ label }) => label === 'bash install'),
    ...(attachment ? [attachment] : []),
    ...commands.filter(({ label }) => label === 'bash serve'),
    ...commands.filter(command => command.label === 'bash' && command !== attachment),
  ];
  const run = (code, options = {}) => exec('bash', ['-euc', code], { cwd: root, env, timeout: 300000, ...options });
  for (const [index, { file, label, code }] of ordered.entries()) {
    await t.test(file + ' block ' + (index + 1), async subtest => {
      if (label === 'bash serve') {
        // The documented command uses the default port. The suite may run beside a user service.
        env.HOPPER_URL = await start('exec ' + code.trim() + ' --port 0', env, close => { closeService = close; });
        return;
      }
      const { stdout } = await run(code);
      for (const [example, pattern] of examples) {
        if (code.includes('examples/' + example)) assert.match(stdout, pattern, example);
      }
      if (file === 'docs/api.md' && code.includes('curl ')) {
        const response = JSON.parse(stdout);
        assert.equal(response.ok, true);
        assert.equal(response.data.sessionId, null);
      }
      if (file === 'docs/api.md' && code.includes('node --input-type')) assert.match(stdout, /45 \/price/);
      if (file === 'docs/quickstart.md' && code.includes('hopper see https://fixture.invalid/wizard')) {
        assert.match(stdout, /"label": "Title"/);
        assert.match(stdout, /"label": "Submit application"/);
      }
      subtest.diagnostic('Executed against local fixtures.');
    });
  }

  const scripts = (await readdir(join(root, 'examples'))).filter(file => /\.(mjs|py)$/.test(file)).sort();
  assert.deepEqual(scripts, [...examples.keys()].sort());
  for (const [file, expected] of examples) {
    await t.test(file, async () => {
      const source = await readFile(join(root, 'examples', file), 'utf8');
      assert.match(source, /^(?:\/\/|#) \S/);
      assert.ok(source.trimEnd().split('\n').length < 40, file);
      // The documented attachment command already exercised this standalone example.
      if (file === 'attach-tab.mjs' && attachment) return;
      const python = file.endsWith('.py');
      const { stdout } = await run((python ? 'python3' : 'node') + ' examples/' + file, {
        env: python ? { ...env, HOPPER_TOKEN_FILE: undefined } : env,
      });
      assert.match(stdout, expected);
    });
  }

  await t.test('Python requests hit the running service', async () => {
    const { stderr } = await run('python3 -m unittest discover -v -s sdk/python/tests');
    assert.match(stderr, /Ran 2 tests[\s\S]*\bOK\b/);
  });
});
