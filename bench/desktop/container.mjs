import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { basename, dirname, extname } from 'node:path';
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
export const dockerLifecycle = (...args) => execute('docker', args, { ...options, timeout: 300000 })
  .then(({ stdout }) => stdout.trim());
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

export async function startContainer(image, name, guestSource) {
  await swapReady();
  const start = now();
  if (guestSource) {
    await dockerLifecycle('create', '--name', name, ...sandbox, image);
    await dockerLifecycle('cp', guestSource + '/.', name + ':' + guestBench);
    await dockerLifecycle('start', name);
  } else {
    await dockerLifecycle('run', '-d', '--name', name, ...sandbox, image);
  }
  try {
    await dockerLifecycle('exec', name, 'timeout', '120', 'sh', '-c',
      'until test -S /run/desktop/observer.sock; do sleep 1; done');
  } catch (error) {
    throw Error('Desktop did not start. ' + (await logs(name).catch(() => error.message)));
  }
  return ms(start);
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
  else if (row.type === 'activate' || row.type === 'save-result') {
    const id = await activateWindow(container, row);
    if (row.type === 'activate') {
      if (!id) throw Error('Window unavailable. ' + row.title);
      return;
    }
    for (const action of row.actions) {
      if (!id || (action.type === 'key' && await code(container, 'getactivewindow') !== id)) return false;
      await apply(container, action);
    }
    return true;
  } else throw Error('Unknown setup step.');
}

const normalizeTitle = title => title.toLowerCase().replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim();

export function windowMatches(row, title) {
  const needle = normalizeTitle(row.title);
  const seen = normalizeTitle(title);
  if (row.strict ? seen === needle : seen.includes(needle)) return true;
  if (!row.strict && needle === 'gnu image manipulation program') return /(?:^|[ -])gimp$/.test(seen);
  if (row.type !== 'save-result') return false;
  // A LibreOffice build can hide the extension or add a modified marker.
  const document = basename(row.path).toLowerCase();
  const suffix = needle.slice(document.length);
  if (!needle.startsWith(document) || !/^ - libreoffice (writer|calc|impress)$/.test(suffix)
      || !seen.endsWith(suffix)) return false;
  const seenDocument = seen.slice(0, -suffix.length).replace(/^\*\s*|\s*\*$/g, '');
  return seenDocument === document || seenDocument === basename(document, extname(document));
}

async function activateWindow(container, row) {
  const end = now() + (row.app === 'code' ? 120000 : 6000);
  do {
    const clients = await guest(container, 'xprop', '-root', '_NET_CLIENT_LIST_STACKING');
    const ids = (clients.match(/0x[0-9a-f]+/gi) ?? []).reverse();
    const matches = [];
    for (const id of ids) {
      const title = await code(container, 'getwindowname', id).catch(() => '');
      const identity = row.app === 'code' ? await guest(container, 'xprop', '-id', id, 'WM_CLASS').catch(() => '') : '';
      if (windowMatches(row, title) || /, "Code"\s*$/i.test(identity)) matches.push(id);
    }
    if (matches.length && (row.type !== 'save-result' || matches.length === 1)) {
      const id = String(Number(matches[0]));
      await code(container, 'windowactivate', '--sync', id);
      return id;
    }
    await delay(250);
  } while (now() < end);
  return null;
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
