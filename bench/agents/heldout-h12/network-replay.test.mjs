import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fulfill, openNetworkReplay, requestKey, responseHeaders, sha256 } from './network-replay.mjs';

test('offline replay preserves bodies, status and redirects and reports exact misses', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-replay-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const events = [];
  const url = 'https://example.test/form?q=New%20York&lang=en';
  const body = Buffer.from([0, 5, 200, 255]);
  const digest = sha256(body);
  await writeFile(join(directory, digest), body);
  const archive = openNetworkReplay(directory, {
    [requestKey('GET', url)]: { sha256: digest, status: 200, headers: { 'content-type': 'font/woff2' } },
    [requestKey('GET', 'https://example.test/start')]: { sha256: digest, status: 302, headers: { location: '/form' } },
    [requestKey('GET', 'https://example.test/ambiguous')]: { ambiguous: true },
  }, event => events.push(event));
  assert.deepEqual((await archive.read('GET', url + '#section')).body, body);
  assert.equal((await archive.read('GET', 'https://example.test/start')).redirect, 'https://example.test/form');
  for (const [method, missing] of [
    ['GET', url.replace('%20', '+')], ['GET', 'https://example.test/form?lang=en&q=New%20York'],
    ['HEAD', url], ['POST', url], ['GET', 'https://example.test/ambiguous'],
  ]) assert.equal(await archive.read(method, missing), undefined);
  await writeFile(join(directory, digest), 'damaged');
  assert.equal(await archive.read('GET', url), undefined);
  assert.deepEqual(events.map(event => event.reason), [
    'no exact recorded response', 'no exact recorded response', 'no exact recorded response', 'no exact recorded response',
    'ambiguous response', 'Response digest mismatch',
  ]);
});

test('CDP serves decoded bodies and aborts archive misses', async () => {
  const headers = responseHeaders(new Headers({
    'content-encoding': 'gzip', 'content-length': '30', 'set-cookie': 'session=anonymous',
    'content-type': 'application/javascript', 'access-control-allow-origin': '*',
  }));
  assert.deepEqual(headers, { 'access-control-allow-origin': '*', 'content-type': 'application/javascript' });
  const calls = [];
  const send = (...args) => calls.push(args);
  const body = Buffer.from('document.title = "ready"');
  await fulfill(send, 'script', { status: 200, headers, body });
  await fulfill(send, 'missing');
  assert.equal(calls[0][0], 'Fetch.fulfillRequest');
  assert.deepEqual(Buffer.from(calls[0][1].body, 'base64'), body);
  assert.deepEqual(calls[1], ['Fetch.failRequest', { requestId: 'missing', errorReason: 'BlockedByClient' }]);
});
