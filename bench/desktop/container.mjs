import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { swapReady } from '../../src/timing.mjs';

const execute = promisify(execFile);
const guestBench = '/opt/hopper/bench/desktop/';
const sandbox = ['--label', 'org.hopper.desktop=benchmark', '--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--shm-size', '192m', '--memory', '2304m', '--pids-limit', '512'];
const env = { ...process.env };
delete env.CLAUDECODE;
export const options = { cwd: tmpdir(), env, timeout: 45000, maxBuffer: 6 * 1024 * 1024 };
export const docker = (...args) => execute('docker', args, options).then(({ stdout }) => stdout.trim());
export const guest = (container, ...args) => docker('exec', container, ...args);
const code = (name, ...args) => guest(name, 'xdotool', ...args);
export const now = () => performance.now();
export const ms = start => +(now() - start).toFixed(3);

export class Bridge {
  constructor(container) {
    this.child = spawn('docker', ['exec', '-i', container, 'node', guestBench + 'bridge.mjs'],
      { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'inherit'] });
    this.inflight = new Map();
    this.next = 0;
    this.lines = createInterface({ input: this.child.stdout });
    this.lines.on('line', line => {
      const result = JSON.parse(line);
      this.inflight.get(result.id)?.resolve(result);
    });
    this.child.on('error', error => this.inflight.forEach(pending => pending.reject(error)));
    this.child.on('close', () => this.inflight.forEach(pending => pending.reject(Error('Desktop bridge disconnected.'))));
    this.child.stdin.on('error', () => {});
  }

  async call(method, args = {}) {
    const rpcId = ++this.next;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        this.inflight.set(rpcId, { resolve, reject });
        timer = setTimeout(() => reject(Error('Desktop bridge did not respond.')), 16000);
        this.child.stdin.write(JSON.stringify({ ...args, rpcId, method }) + '\n', error => {
          if (error) reject(error);
        });
      });
    } finally {
      clearTimeout(timer);
      this.inflight.delete(rpcId);
    }
  }

  close() {
    this.child.stdin.end();
  }
}

async function logs(name) {
  const { stdout, stderr } = await execute('docker', ['logs', '--tail', '30', name], options);
  return (stderr + stdout).trim().slice(-2400);
}

export async function startContainer(image, name) {
  await swapReady();
  const start = now();
  await docker('run', '-d', '--name', name, ...sandbox, image);
  const deadline = now() + 60000;
  while (now() < deadline) {
    const ready = await guest(name, 'test', '-S', '/run/desktop/observer.sock').then(() => true, () => false);
    if (ready) return ms(start);
    const running = await docker('inspect', '--format', '{{.State.Running}}', name);
    if (running !== 'true') throw Error(await logs(name));
    await delay(100);
  }
  throw Error('Desktop did not start. ' + (await logs(name)));
}

async function boundedAsset(container, asset, path) {
  await guest(container, 'mkdir', '-p', dirname(path));
  const copy = spawn('docker', ['exec', '-i', container, 'python3', '-c',
    'import os, shutil, sys; os.umask(0o77); target=open(sys.argv[1],"wb"); shutil.copyfileobj(sys.stdin.buffer,target)',
    path], { ...options, stdio: ['pipe', 'ignore', 'pipe'] });
  let error = '';
  copy.stderr.setEncoding('utf8');
  copy.stderr.on('data', text => { error = (error + text).slice(-1000); });
  const finished = new Promise((resolve, reject) => {
    copy.once('error', reject);
    copy.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(Error(error || 'Asset copy exited ' + (signal ?? code)));
    });
  });
  await Promise.all([finished, pipeline(createReadStream(asset), copy.stdin)]);
}

export async function apply(container, row) {
  if (row.type === 'sequence') {
    for (const action of row.actions) await apply(container, action);
  } else if (row.type === 'download') await boundedAsset(container, row.asset, row.path);
  else if (row.type === 'mkdir') await guest(container, 'mkdir', '-p', '--', row.path);
  else if (row.type === 'unzip') {
    await guest(container, '/usr/bin/python3', '-c', [
      'import sys, zipfile', 'from pathlib import Path', 'archive = zipfile.ZipFile(sys.argv[1])',
      'target = Path(sys.argv[2]).resolve()', 'entries = archive.infolist()',
      'assert len(entries) <= 5000 and sum(item.file_size for item in entries) <= 128 * 1024 * 1024',
      'assert all((target / item.filename).resolve().is_relative_to(target) for item in entries)',
      'archive.extractall(target)',
    ].join('\n'), row.path, row.directory);
  } else if (row.type === 'launch') await docker('exec', '-d', container, guestBench + 'launch.sh', row.app, ...row.args);
  else if (row.type === 'sleep') await delay(row.seconds * 1000);
  else if (row.type === 'key') await code(container, 'key', '--clearmodifiers', row.key);
  else if (row.type === 'type') await code(container, 'type', '--clearmodifiers', '--', row.text);
  else if (row.type === 'activate') {
    const normalize = title => title.toLowerCase().replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim();
    const needle = normalize(row.title);
    const end = now() + 6000;
    do {
      const windows = await code(container, 'search', '--onlyvisible', '--name', '.*').catch(() => '');
      for (const id of windows.split('\n').reverse().filter(Boolean)) {
        const title = normalize(await code(container, 'getwindowname', id).catch(() => ''));
        const gimp = !row.strict && needle === 'gnu image manipulation program' && /(?:^|[ -])gimp$/.test(title);
        if ((row.strict ? title === needle : title.includes(needle)) || gimp) {
          await code(container, 'windowactivate', '--sync', id);
          return;
        }
      }
      await delay(100);
    } while (now() < end);
    throw Error('Evaluator window unavailable. ' + row.title);
  } else throw Error('Unknown setup step.');
}

export async function waitForWindow(bridge, launch) {
  const end = now() + 60000;
  const openingGimpFile = launch?.app === 'gimp' && launch.args.some(argument => argument.startsWith('/home/hopper/'));
  do {
    const view = await bridge.call('observe', { nativeOnly: true });
    const officeSplash = launch?.app === 'libreoffice' && /^LibreOffice(?: \d+(?:\.\d+)*)?$/.test(view.title ?? '');
    const gimpSplash = openingGimpFile && view.title === 'GNU Image Manipulation Program' && !view.nodes;
    if (view.window && view.title && !officeSplash && !gimpSplash) return;
    await delay(150);
  } while (now() < end);
  throw Error('No active application window finished opening.');
}

export async function resources(container) {
  const data = await guest(container, '/usr/bin/python3', '-c',
    'import json; from pathlib import Path; c=Path("/sys/fs/cgroup"); cpu=dict(x.split() for x in (c/"cpu.stat").read_text().splitlines()); print(json.dumps({"memoryBytes":int((c/"memory.current").read_text()),"peakMemoryBytes":int((c/"memory.peak").read_text()) if (c/"memory.peak").exists() else None,"cpuMs":int(cpu["usage_usec"])/1000}))');
  return JSON.parse(data);
}
