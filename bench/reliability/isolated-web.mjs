import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { poll } from '../agents/audit.mjs';

const here = name => fileURLToPath(new URL(name, import.meta.url));

export async function launchWeb({ row, directory, chromium, mode }) {
  await mkdir(directory, { recursive: true });
  if (row.trial.file) await copyFile(here('../../fixtures/' + row.trial.file), join(directory, row.trial.file));
  const sockets = await mkdtemp(join(tmpdir(), 'hopper-reliability-'));
  const socketPath = join(sockets, 'mcp.sock');
  const worker = spawn('unshare', ['-Urnp', '--mount-proc', '--fork', '--kill-child', here('../agents/isolated.sh'),
    here('../agents/worker.mjs'), 'hopper', row.task, directory, directory, row.replay, resolve(chromium), socketPath, row.suite, mode],
  { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: process.env.PATH, LANG: 'C.UTF-8', DO_NOT_TRACK: '1' } });
  let stderr = '', channel, closed = false, serial = 0;
  const waiting = new Map();
  const done = new Promise(resolve => {
    worker.once('error', error => { stderr = error.message; });
    worker.once('close', status => { closed = true; resolve(status); });
  });
  worker.stderr.on('data', data => { stderr = (stderr + data).slice(-2000); });

  function fail(error) {
    for (const entry of waiting.values()) entry.reject(error);
  }

  async function close() {
    channel?.end();
    let timer;
    await Promise.race([done, new Promise(resolve => { timer = setTimeout(resolve, 5000); })]);
    clearTimeout(timer);
    if (!closed) worker.kill('SIGKILL');
    channel?.destroy();
    await done;
    await rm(sockets, { recursive: true, force: true });
  }

  function request(method, params) {
    if (closed || channel.destroyed) throw Error('Offline worker disconnected.');
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timed = setTimeout(() => reject(Error('Offline worker did not answer ' + method)), 90000);
      waiting.set(id, {
        resolve: value => { clearTimeout(timed); resolve(value); },
        reject: error => { clearTimeout(timed); reject(error); },
      });
      channel.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    }).finally(() => waiting.delete(id));
  }

  try {
    await Promise.race([poll(() => readFile(join(directory, 'worker-ready')).then(() => true), 240000),
      done.then(status => { throw Error(stderr || 'Offline worker stopped with ' + status); })]);
    channel = createConnection(socketPath);
    await new Promise((resolve, reject) => {
      channel.once('connect', resolve);
      channel.once('error', reject);
    });
    channel.on('error', fail);
    channel.on('close', () => fail(Error('Offline worker disconnected.')));
    createInterface({ input: channel, crlfDelay: Infinity }).on('line', line => {
      try {
        const response = JSON.parse(line);
        const pending = waiting.get(response.id);
        if (response.error) pending?.reject(Error(response.error.message));
        else pending?.resolve(response.result);
      } catch (error) { fail(error); }
    });
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'hopper-reliability', version: '1' } });
  } catch (error) {
    await close();
    throw error;
  }

  const audit = join(directory, 'audit.jsonl');
  let offset = 0;
  async function events() {
    const file = await open(audit, 'r');
    try {
      const { size } = await file.stat();
      const bytes = Buffer.alloc(size - offset);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
      const limit = bytes.subarray(0, bytesRead).lastIndexOf(10) + 1;
      offset += limit;
      return bytes.subarray(0, limit).toString().split('\n').filter(Boolean).map(JSON.parse);
    } finally { await file.close(); }
  }

  async function invoke(name, args) {
    const reply = await request('tools/call', { name, arguments: args });
    const text = reply?.content?.find(part => part.type === 'text')?.text;
    let body;
    try { body = JSON.parse(text); } catch {}
    const sessionId = body?.sessionId ?? text?.match(/^Session ([0-9a-f-]{36})$/m)?.[1];
    return { reply, text, body, sessionId, guard: reply.structuredContent?.data?.guard ?? body?.guard, failed: Boolean(reply.isError) };
  }
  return { close, request, invoke, events };
}
