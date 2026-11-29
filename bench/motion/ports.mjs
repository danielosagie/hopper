import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { motionExecutor } from '../../src/motion.mjs';

const execute = promisify(execFile);
const here = name => fileURLToPath(new URL(name, import.meta.url));
const docker = async (...args) => (await execute('docker', args, { cwd: tmpdir(), timeout: 30000 })).stdout.trim();

function connect(child, transport, finish, startupMs = 30000) {
  let nextId = 0;
  let readyResolve, readyReject;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  ready.catch(() => {});
  const timer = setTimeout(() => readyReject(Error('Motion worker did not start.')), startupMs);
  function failed(error) {
    clearTimeout(timer);
    readyReject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  transport.receive(row => {
    if (row.ready) {
      clearTimeout(timer);
      readyResolve();
    } else if (row.error) pending.get(row.id)?.reject(Error(row.error));
    else pending.get(row.id)?.resolve(row.value ?? row.result);
  });
  child.once('error', failed);
  const closed = new Promise(resolve => child.once('close', (code, signal) => {
    failed(Error('Motion worker exited with ' + (code ?? signal) + '.'));
    resolve();
  }));
  return {
    pid: child.pid, ready,
    async request(method, args, timeoutMs = 20000) {
      await ready;
      const id = ++nextId;
      let timeout;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timeout = setTimeout(() => reject(Error('Motion worker timed out in ' + method + '.')), timeoutMs);
          transport.send({ id, method, args }, error => { if (error) reject(error); });
        });
      } finally {
        clearTimeout(timeout);
        pending.delete(id);
      }
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      finish();
      await Promise.race([closed, delay(6000, undefined, { ref: false }).then(() => child.kill('SIGKILL'))]);
    },
  };
}

export function browserWorker() {
  const child = spawn('unshare', ['-Urn', 'sh', '-c', 'ip link set lo up && exec "$@"', 'motion',
    process.execPath, here('browser-worker.mjs')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const worker = connect(child, {
    send: child.send.bind(child), receive: listener => child.on('message', listener),
  }, () => { if (child.connected) child.send({ method: 'shutdown' }, () => {}); }, 90000);
  return worker;
}

export async function desktopContainer(image) {
  const name = 'hopper-motion-' + randomUUID().slice(0, 12);
  let disposed = false;
  const close = async () => {
    if (!disposed) {
      disposed = true;
      await docker('rm', '-f', name).catch(() => {});
    }
  };
  try {
    await docker('run', '-d', '--pull', 'never', '--name', name, '--network', 'none', '--cap-drop', 'ALL', '--security-opt',
      'no-new-privileges', '--pids-limit', '128', '--memory', '512m', '--label', 'org.hopper.desktop=benchmark', image);
    const end = performance.now() + 90000;
    while (true) {
      if (await docker('exec', name, 'test', '-S', '/run/desktop/observer.sock').then(() => true, () => false)) break;
      if (performance.now() >= end) {
        const logs = await docker('logs', '--tail', '20', name).catch(() => '');
        throw Error('B3 desktop observer did not start. ' + logs.slice(-1200));
      }
      await delay(100);
    }
    await docker('cp', here('desktop.py'), name + ':/tmp/motion-task.py');
    return {
      close,
      async open({ task, seed, ...options }) {
        const child = spawn('docker', ['exec', '-i', '-e', 'GDK_BACKEND=x11', name, 'sh', '-c',
          'DBUS_SESSION_BUS_ADDRESS=$(cat /run/desktop/bus); export DBUS_SESSION_BUS_ADDRESS; exec /usr/bin/python3 /tmp/motion-task.py "$@"',
          'motion-task', task, String(seed)], { stdio: ['pipe', 'pipe', 'inherit'] });
        child.stdin.on('error', () => {});
        const lines = createInterface({ input: child.stdout });
        const port = connect(child, {
          send: (row, done) => child.stdin.write(JSON.stringify(row) + '\n', done),
          receive: listener => lines.on('line', line => listener(JSON.parse(line))),
        }, () => child.stdin.end(), 60000);
        try { await port.ready; }
        catch (error) { await port.close(); throw error; }
        const adapter = Object.fromEntries(['observe', 'point', 'frame', 'condition', 'watch', 'drain', 'beginAction',
          'mutations', 'pending', 'animations', 'pixels', 'input'].map(method => [method, args => port.request(method, args)]));
        const read = adapter.observe;
        adapter.observe = async () => ({ ...await read(), at: Number(process.hrtime.bigint()) / 1e6 });
        const executor = motionExecutor(adapter, options);
        return { ...executor, request: port.request, close: port.close };
      },
      async resources() {
        const result = await docker('exec', name, 'cat', '/sys/fs/cgroup/cpu.stat', '/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory.peak');
        const rows = result.split('\n');
        return { cpuMs: Number(rows.find(row => row.startsWith('usage_usec '))?.split(' ')[1]) / 1000,
          rssBytes: Number(rows.at(-2)), peakBytes: Number(rows.at(-1)) };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
