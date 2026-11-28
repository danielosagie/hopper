import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { poll } from './audit.mjs';
import { apps } from './replay.mjs';
import { swapReady } from '../../src/timing.mjs';

const { HOPPER_TEST_REPLAY: replay, HOPPER_TEST_CHROMIUM: chromium } = process.env;
const local = name => fileURLToPath(new URL(name, import.meta.url));

test('Excalidraw replay verifies existing text and shapes before retrying', {
  skip: !replay || !chromium ? 'Set HOPPER_TEST_REPLAY and HOPPER_TEST_CHROMIUM' : false,
  timeout: 240000,
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-canvas-'));
  const socketPath = join(directory, 'mcp.sock');
  await writeFile(join(directory, 'audit.jsonl'), '');
  await swapReady();
  const worker = spawn('unshare', ['-Urnp', '--mount-proc', '--fork', '--kill-child',
    local('isolated.sh'), local('worker.mjs'), 'hopper', 'excalidraw', directory, directory, replay, chromium, socketPath],
    { stdio: ['ignore', 'ignore', 'inherit'] });
  worker.on('error', () => {});
  const stopped = new Promise(resolve => worker.once('close', resolve));
  let socket;
  t.after(async () => {
    socket?.destroy();
    worker.kill('SIGKILL');
    await stopped;
    await rm(directory, { recursive: true, force: true });
  });
  await Promise.race([
    poll(() => readFile(join(directory, 'worker-ready')).then(() => true).catch(() => false), 180000),
    stopped.then(code => { throw Error('Replay worker exited with ' + code); }),
  ]);
  socket = createConnection(socketPath);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params) {
    socket.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const { value } = await lines.next();
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.ifError(reply.error);
    const { result } = reply;
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
    return result.content?.[0]?.text;
  }
  const call = (name, args) => rpc('tools/call', { name: 'hopper_' + name, arguments: args });
  await rpc('initialize', { protocolVersion: '2025-11-25' });
  const opened = await call('see', { url: apps.excalidraw.mirror + '/excalidraw/' });
  const sessionId = opened.match(/Session ([-\w]+)/)[1];
  const act = async args => JSON.parse(await call('act', { sessionId, ...args }));
  const text = { op: 'canvas_text', value: 'Mooring A' };
  assert.equal((await act(text)).proof[0].alreadyPresent, false);
  assert.equal((await act({ ...text, at: { x: 460, y: 300 } })).proof[0].alreadyPresent, true);
  const shape = { op: 'canvas_shape', value: 'rectangle', at: { x: 460, y: 300 }, to: { x: 540, y: 390 } };
  assert.equal((await act(shape)).proof[0].alreadyPresent, false);
  const repeated = await act(shape);
  assert.equal(repeated.proof[0].alreadyPresent, true);
  assert.deepEqual(repeated.guard, { safetyVerified: true, writesReleased: 0, blockedClicks: 0, blockedFormSubmits: 0, blockedRequests: {} });
  const audit = (await readFile(join(directory, 'audit.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(audit.filter(event => event.type === 'app-state').at(-1).state, { labels: ['Mooring A'], editing: false });
  assert.equal(audit.find(event => event.type === 'namespace').outboundProbe, 'ENETUNREACH');
  assert.ok(!audit.some(event => ['browser-write', 'write-denied', 'submit-attempt'].includes(event.type)));
});
