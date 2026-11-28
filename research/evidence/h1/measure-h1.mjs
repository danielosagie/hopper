import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { getEncoding } from 'js-tiktoken';
import { applicationUrl, facebookUrl, jobGoal, listingUrl, profile } from './fixtures/f8/demo.mjs';

const encoding = getEncoding('o200k_base');
const count = value => encoding.encode(value).length;
const times = [];
const measurements = [];
for (let attempt = 0; attempt < 5; attempt++) {
  const state = await mkdtemp(join(tmpdir(), 'hopper-cold-'));
  const start = performance.now();
  const processHandle = spawn(process.execPath, ['cli/hopper.mjs', 'mcp', '--offline'],
    { env: { ...process.env, HOPPER_HOME: state }, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(processHandle, 'exit');
  const replies = new Map();
  const reader = createInterface({ input: processHandle.stdout });
  reader.on('line', line => {
    const message = JSON.parse(line);
    const pending = replies.get(message.id);
    if (!pending) return;
    replies.delete(message.id);
    if (message.error) pending.reject(Error(JSON.stringify(message.error)));
    else pending.resolve(message.result);
  });
  let id = 0;
  function request(method, params) {
    const mine = ++id;
    return new Promise((resolve, reject) => {
      replies.set(mine, { resolve, reject });
      processHandle.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }) + '\n');
    });
  }
  async function call(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    const text = result.content[0].text;
    if (attempt === 0) measurements.push({ tool: name, inputTokens: count(JSON.stringify(args)),
      outputTokens: count(text), output: text });
    return text;
  }
  try {
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture-measurement', version: '1' } });
    processHandle.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const { tools } = await request('tools/list');
    assert.equal(tools.length, 5);
    const page = await call('hopper_see', { url: listingUrl });
    times.push(Math.round(performance.now() - start));
    if (attempt === 0) {
      const { sessionId } = JSON.parse(page.split('\n').at(-1));
      const id = Number(page.match(/^(\d+) text Title\b/m)?.[1]);
      assert.ok(id, page);
      await call('hopper_act', { sessionId, intents: [{ id, op: 'fill', value: 'Fixture title' }] });
      const extract = JSON.parse(await call('hopper_extract', { url: facebookUrl,
        schema: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] } }));
      assert.equal(extract.data.price, 45);
      const run = JSON.parse(await call('hopper_run', { url: applicationUrl, goal: jobGoal, data: profile, stopAt: 'submit' }));
      assert.equal(run.data.stop, 'Submit application');
      assert.equal(run.proof.safetyVerified, true);
      await call('hopper_runs', { limit: 5 });
    }
  } finally {
    processHandle.stdin.end();
    const [code] = await exited;
    await rm(state, { recursive: true, force: true });
    assert.equal(code, 0);
  }
}
console.log(JSON.stringify({ tokenizer: 'o200k_base', coldStartToSeeMs: times, measurements }, null, 2));
