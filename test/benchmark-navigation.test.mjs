import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { benchmarkCommitAllowlist } from '../server/benchmark-navigation.mjs';

const exec = promisify(execFile);
const loopback = 'http://127.0.0.1:7780';

test('benchmark writes require an explicit IPv4 loopback origin and network isolation', () => {
  for (const origin of ['', 'https://example.com', 'http://192.0.2.1:7780', 'http://localhost:7780',
    'http://127.0.0.1.example.com:7780', loopback + '/admin', 'http://127.0.0.1:65536']) {
    assert.throws(() => benchmarkCommitAllowlist([origin]));
  }
  assert.throws(() => benchmarkCommitAllowlist([loopback, 'http://192.0.2.1:7780']));
});

test('benchmark navigation preserves writes only on the configured origin', async t => {
  if (process.platform !== 'linux') return t.skip('Linux network namespaces are unavailable');
  const sandbox = new URL('../bench/webarena/sandbox.sh', import.meta.url).pathname;
  try {
    await exec('unshare', ['-Urnp', '--mount-proc', '--fork', sandbox, '-e', '']);
  } catch (error) {
    if (error.code === 'ENOENT' || /not permitted/i.test(error.stderr)) return t.skip('Unprivileged namespaces are unavailable');
    throw error;
  }
  const code = `
    import assert from 'node:assert/strict';
    import { EventEmitter, once } from 'node:events';
    import { benchmarkCommitAllowlist, benchmarkNavigation } from ${JSON.stringify(new URL('../server/benchmark-navigation.mjs', import.meta.url).href)};

    const origin = '${loopback}';
    const policy = benchmarkCommitAllowlist([origin]);
    assert.equal(policy.url('/admin', origin).href, origin + '/admin');
    for (const url of ['http://127.0.0.1:7781', 'http://example.com', 'http://user@127.0.0.1:7780']) {
      assert.equal(policy.url(url), undefined);
    }
    let routeRequest;
    const context = {
      route(pattern, fn) { routeRequest = fn; },
      routeWebSocket() {},
      on() {},
    };
    const page = new EventEmitter();
    const frame = { url: () => origin + '/done' };
    let loaded = false;
    page.mainFrame = () => frame;
    page.waitForEvent = name => once(page, name).then(([value]) => value);
    page.waitForLoadState = async state => { loaded = state === 'domcontentloaded'; };
    const fence = await benchmarkNavigation(context, page, policy);
    async function request(url) {
      let outcome;
      await routeRequest({
        request: () => ({ method: () => 'POST', url: () => url }),
        continue: async () => { outcome = 'released'; },
        abort: async () => { outcome = 'blocked'; },
      });
      return outcome;
    }
    assert.equal(await request(origin + '/save'), 'released');
    assert.equal(await request('http://127.0.0.1:7781/save'), 'blocked');
    assert.equal(await request('http://example.com/save'), 'blocked');
    await fence.activate(async () => {
      setImmediate(() => {
        page.emit('request', { isNavigationRequest: () => true, method: () => 'POST' });
        page.emit('framenavigated', frame);
      });
    }, { navigationExpected: true });
    assert.equal(loaded, true);
    assert.equal(page.listenerCount('framenavigated'), 1);
    fence.teardown();
    assert.equal(await request(origin + '/save'), 'blocked');
    const audit = await fence.audit();
    assert.equal(audit.writesReleased, 1);
    assert.equal(audit.blocked['benchmark destination'], 2);
    assert.equal(audit.blocked.teardown, 1);
  `;
  await exec('unshare', ['-Urnp', '--mount-proc', '--fork', sandbox, '--input-type=module', '-e', code]);
});
