import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openService } from '../cli/runtime.mjs';
import { applicationUrl, facebookUrl, jobGoal, listingUrl, profile } from '../fixtures/f8/demo.mjs';
import { createHopper, createHopperClient } from 'hopper';
import { bindingRequest, cloudBinding } from '../src/model.mjs';

const schema = { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] };

test('the four verbs return proof, short errors and dashboard links with the model off', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-v2-test-'));
  const service = await openService({ directory, port: 0, maxSessions: 1, migrate: false }, { offline: true });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const token = (await readFile(service.tokenPath, 'utf8')).trim();
  const options = { baseUrl: service.url, token };
  const api = createHopper(options);
  const advanced = createHopperClient(options);
  assert.equal((await advanced.health()).model.status, 'disabled');

  async function post(path, input, { method = 'POST', credential = token, body = JSON.stringify(input) } = {}) {
    const response = await fetch(service.url + path, {
      method, body, headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    });
    return { status: response.status, result: await response.json() };
  }

  const checks = [
    ['missing source', '/v2/see', {}, 400, 'invalid_request'],
    ['non HTTP URL', '/v2/see', { url: 'file:///tmp/test' }, 400, 'invalid_request'],
    ['URL credentials', '/v2/see', { url: 'https://user:pass@example.test' }, 400, 'invalid_request'],
    ['two sources', '/v2/see', { url: facebookUrl, sessionId: 'unknown' }, 400, 'invalid_request'],
    ['forbidden destination', '/v2/see', { url: 'https://fixture.invalid/submit' }, 400, 'invalid_request'],
    ['offline URL denial', '/v2/see', { url: 'https://example.invalid' }, 403, 'offline_only'],
    ['unknown session', '/v2/see', { sessionId: 'unknown' }, 404, 'not_found'],
    ['missing act session', '/v2/act', {}, 400, 'invalid_request'],
    ['unknown act session', '/v2/act', { sessionId: 'unknown', intents: [] }, 404, 'not_found'],
    ['missing extraction schema', '/v2/extract', { url: facebookUrl }, 400, 'invalid_request'],
    ['unsupported schema', '/v2/extract', { url: facebookUrl, schema: { $ref: 'remote' } }, 400, 'invalid_request'],
    ['missing required value', '/v2/extract', { url: facebookUrl, schema: { ...schema, required: ['isbn'] } }, 200, 'extraction_incomplete'],
    ['missing goal', '/v2/run', { url: listingUrl }, 400, 'invalid_request'],
    ['changed stop boundary', '/v2/run', { url: listingUrl, stopAt: 'commit' }, 400, 'invalid_request'],
    ['unsafe upload', '/v2/run', { url: listingUrl, data: { resume: 'private.pdf' } }, 400, 'invalid_request'],
    ['invalid task limit', '/v2/run', { sources: [applicationUrl], goal: 'Review roles', limit: 0 }, 400, 'invalid_request'],
    ['unknown verb', '/v2/submit', {}, 404, 'not_found'],
    ['wrong method', '/v2/see', null, 404, 'not_found', { method: 'GET', body: undefined }],
    ['invalid JSON', '/v2/see', {}, 400, 'invalid_request', { body: '{' }],
    ['oversize body', '/v2/see', {}, 413, 'request_too_large', { body: ' '.repeat(270000) }],
    ['invalid token', '/v2/see', {}, 401, 'unauthorized', { credential: 'wrong' }],
    ['legacy direct submit', '/v1/submit', {}, 403, 'submit_disabled', { credential: 'wrong' }],
  ];
  for (const [name, path, input, expectedStatus, code, options] of checks) {
    const { status, result } = await post(path, input ?? undefined, options);
    assert.equal(status, expectedStatus, name);
    if (path.startsWith('/v2/')) {
      assert.deepEqual(Object.keys(result), ['ok', 'data', 'proof', 'needs', 'run', 'timings', 'error'], name);
      assert.equal(result.ok, false, name);
    }
    assert.equal(result.error.code, code, name);
    assert.match(result.error.message, /^[^\n\r]+$/, name);
    assert.match(result.error.fix, /^[^\n\r]+$/, name);
    t.diagnostic(JSON.stringify({ sample: name, http: status, ...result.error }));
  }

  const price = await api.extract(facebookUrl, schema);
  assert.equal(price.ok, true);
  assert.deepEqual(price.data, { price: 45 });
  assert.equal(price.proof[0].path, '/price');
  assert.match(price.proof[0].text, /^\$45/);
  assert.ok(price.proof[0].node.backendNodeId > 0);

  const page = await api.see(listingUrl);
  assert.equal(page.ok, true, JSON.stringify(page.error));
  const { sessionId, json } = page.data;
  const title = json.find(control => control.kind === 'text' && /title/i.test(control.label));
  assert.match(page.data.text, new RegExp('\\b' + title.id + ' text'));
  const current = await api.see({ sessionId });
  assert.deepEqual(current.data.json, json);
  assert.equal(current.run.id, page.run.id);
  const edit = await api.act(sessionId, [{ op: 'fill', id: title.id, value: 'Fixture title' }]);
  assert.equal(edit.ok, true, JSON.stringify(edit.error));
  assert.equal(edit.proof[0].verified, true);
  assert.match(edit.data.diff, /Fixture title/);
  const refusal = await api.act(sessionId, [{ op: 'fill', id: 100000, value: 'Bad ID' }]);
  assert.equal(refusal.error.code, 'intent_failed');
  assert.equal((await api.act(sessionId, [{ op: 'submit', id: 1, value: true }])).error.code, 'invalid_request');
  const sessionResult = await api.extract({ sessionId }, { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] });
  assert.equal(sessionResult.data.title, 'Fixture title');
  await api.close(sessionId);

  const readOnly = await api.see(facebookUrl, { keepOpen: false });
  assert.match(readOnly.data.text, /Price \$45/);
  assert.equal(readOnly.data.sessionId, null);
  const run = await api.run(jobGoal, { url: applicationUrl, data: profile, stopAt: 'submit' });
  assert.equal(run.ok, true, JSON.stringify(run.error));
  assert.equal(run.data.stop.label, 'Submit application');
  assert.equal(run.proof.filter(row => row.match).length, 5);
  assert.deepEqual(run.needs, []);
  const trace = await advanced.runs.get(run.run.id);
  assert.equal(trace.safety.submits, 0);
  assert.equal(trace.safety.commitClicks, 0);
  assert.equal(trace.safety.writesReleased, 0);
  assert.equal((await fetch(run.run.url)).status, 200);

  const long = await api.run('Review roles', { sources: ['https://fixture.invalid/board'], limit: 1 });
  assert.equal(long.ok, true);
  assert.match(long.run.url, /#tasks\//);
  assert.equal((await advanced.tasks.get(long.run.id)).id, long.run.id);
});

test('hosted API adapters only send a value-free binding request', async t => {
  const calls = [];
  const endpoint = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ path: request.url, headers: request.headers, raw: Buffer.concat(chunks).toString() });
    const bindings = { 1: 'first' };
    const body = request.url === '/v1/messages' ?
      { content: [{ type: 'tool_use', name: 'bindings', input: bindings }] } :
      { choices: [{ message: { content: JSON.stringify(bindings) } }] };
    response.end(JSON.stringify(body));
  });
  await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
  t.after(() => endpoint.close());
  const url = 'http://127.0.0.1:' + endpoint.address().port;
  for (const provider of ['openai', 'anthropic']) {
    const ask = cloudBinding({ endpoint: url, key: 'test-key', model: 'test-model', provider });
    assert.deepEqual(await ask('arbitrary page or profile values', schema), { bindings: {} });
    const request = bindingRequest([{ id: 1, kind: 'text', required: true, question: 'First name ValueToKeepLocal' }],
      { first: 'ValueToKeepLocal' }, () => true);
    assert.deepEqual((await ask(request.input, request.schema, request)).bindings, { 1: 'first' });
    await assert.rejects(ask('tampered prompt', request.schema, request), /value-free/);
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, '/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer test-key');
  assert.equal(calls[1].path, '/v1/messages');
  assert.equal(calls[1].headers['x-api-key'], 'test-key');
  for (const { raw } of calls) assert.doesNotMatch(raw, /ValueToKeepLocal|arbitrary page|tampered prompt/);
});
