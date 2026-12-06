import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const local = name => fileURLToPath(new URL(name, import.meta.url));

export async function startWorker({ kind, directory, chrome, hopper, playwriter, dist, helper, startupMs = 900_000 }) {
  await mkdir(directory, { recursive: true });
  const runtime = await mkdtemp(join(tmpdir(), 'x4-'));
  const staged = join(runtime, 'bench', 'x4');
  await mkdir(staged, { recursive: true });
  for (const name of ['browser.mjs', 'fixture-server.mjs']) await copyFile(local(name), join(staged, name));
  await copyFile(helper, join(staged, 'playwriter-helper.json'));
  const socketPath = join(runtime, 'sock');
  const stderr = openSync(join(directory, 'worker.log'), 'a');
  const worker = spawn('unshare', ['-Urmnp', '--mount-proc', '--fork', '--kill-child', local('offline.sh'),
    runtime, kind, directory, chrome, hopper, playwriter, dist, local('.')],
  { stdio: ['ignore', stderr, stderr], env: { PATH: process.env.PATH, LANG: 'C.UTF-8', TMPDIR: '/tmp' } });
  closeSync(stderr);
  const done = new Promise(resolve => {
    worker.once('error', error => resolve(error.message));
    worker.once('close', (code, signal) => resolve(code ?? signal));
  });
  let connection;
  let lines;
  const pending = new Map();
  function ended(error) {
    for (const reply of pending.values()) reply.reject(error);
    pending.clear();
  }
  async function close() {
    connection?.destroy();
    worker.kill('SIGKILL');
    await done;
    lines?.close();
    await rm(runtime, { recursive: true, force: true });
    await Promise.all(['cache', 'profile'].map(name => rm(join(directory, name), { recursive: true, force: true })));
  }
  try {
    connection = await Promise.race([
      done.then(code => { throw Error('Offline browser exited during startup: ' + code + '. See ' + join(directory, 'worker.log')); }),
      (async () => {
        const deadline = Date.now() + startupMs;
        while (worker.exitCode === null && worker.signalCode === null && Date.now() < deadline) {
          try {
            return await new Promise((resolve, reject) => {
              const candidate = createConnection(socketPath);
              candidate.once('connect', () => resolve(candidate));
              candidate.once('error', reject);
            });
          } catch { await wait(200); }
        }
        throw Error('Offline browser startup timed out.');
      })(),
    ]);
  } catch (error) {
    await close();
    throw error;
  }
  lines = createInterface({ input: connection, crlfDelay: Infinity });
  lines.on('line', line => {
    const event = JSON.parse(line);
    const reply = pending.get(event.id);
    if (!reply) return;
    pending.delete(event.id);
    if (event.error) reply.reject(Error(event.error));
    else reply.resolve(event.result);
  });
  connection.on('error', ended);
  connection.once('close', () => ended(Error('Offline browser disconnected.')));
  let seq = 0;
  return {
    close,
    request(method, params, signal = AbortSignal.timeout(60_000)) {
      if (connection.destroyed) return Promise.reject(Error('Offline browser disconnected.'));
      signal.throwIfAborted();
      const id = ++seq;
      const reply = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        connection.write(JSON.stringify({ id, method, params }) + '\n');
      });
      const abort = () => {
        const item = pending.get(id);
        pending.delete(id);
        item?.reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      return reply.finally(() => signal.removeEventListener('abort', abort));
    },
  };
}
