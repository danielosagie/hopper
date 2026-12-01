import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { opendir, lstat, mkdir, readdir, realpath, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { observeSessions } from '../../src/observe.mjs';
import { infer } from '../../src/infer.mjs';
import { mcpView } from '../../src/mcp-view.mjs';

const script = name => fileURLToPath(new URL(name, import.meta.url));
const home = '/home/hopper';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const compact = text => text.replace(/[\r\n\t]+/g, ' ').slice(0, 180);
const socket = createConnection(process.env.HOPPER_DESKTOP_SOCKET ?? '/run/desktop/observer.sock');
const events = createInterface({ input: socket });
const pending = new Map();
let requestId = 0;
events.on('line', line => {
  const result = JSON.parse(line);
  pending.get(result.requestId)?.resolve(result);
});
socket.on('error', error => pending.forEach(request => request.reject(error)));
socket.on('close', () => pending.forEach(request => request.reject(Error('Desktop observer disconnected.'))));

async function native(request) {
  const id = ++requestId;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      timer = setTimeout(() => reject(Error('Desktop request timed out.')), 12000);
      socket.write(JSON.stringify({ ...request, requestId: id }) + '\n', error => {
        if (error) reject(error);
      });
    });
  } finally {
    clearTimeout(timer);
    pending.delete(id);
  }
}

async function commandLine(pid) {
  if (!Number.isInteger(pid) || !pid) return '';
  return (await readFile('/proc/' + pid + '/cmdline', 'utf8').catch(() => '')).replaceAll('\0', ' ');
}

const browserConnections = new Map();
async function cdp(view, port) {
  let browser = browserConnections.get(port);
  if (!browser?.isConnected()) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 1800 });
    browserConnections.set(port, browser);
  }
  const pages = browser.contexts().flatMap(context => context.pages());
  const candidates = [];
  for (const page of pages) {
    try {
      const title = await page.title();
      if (title && view.title.includes(title)) candidates.push(page);
    } catch {}
  }
  if (candidates.length !== 1) return null;
  const page = candidates[0];
  const session = await page.context().newCDPSession(page);
  try {
    const observed = await observeSessions([session], false);
    const controls = infer(observed, new Map());
    return { source: 'cdp', url: page.url(), view: mcpView(observed, controls, page.url(), await page.title(),
      { detail: 'full' }).text };
  } finally {
    await session.detach().catch(() => {});
  }
}

async function python(name, args) {
  // execFile has no stdin option. Send bounded JSON over the child pipe.
  let child;
  const promise = new Promise((resolve, reject) => {
    child = execFile('/usr/bin/python3', [script(name)], { timeout: 7000, maxBuffer: 512 * 1024 },
      (error, output) => error ? reject(error) : resolve(JSON.parse(output)));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(args));
  return promise;
}

async function source(view, request) {
  const command = await commandLine(view.pid);
  const app = view.app.toLowerCase();
  const executable = command.split(' ', 1)[0].split('/').at(-1);
  if (command.includes('--remote-debugging-port=9222') || /^(?:google[- ]chrome|chrome|chromium(?:-browser)?)$/.test(app) ||
      /^(?:chrome|chromium)$/.test(executable)) return cdp(view, 9222);
  if (command.includes('--remote-debugging-port=9223') || app === 'code' || app === 'visual studio code') return cdp(view, 9223);
  if (/soffice|libreoffice/.test(command) || app.startsWith('soffice')) {
    return python('documents.py', { title: view.title, sheet: request.sheet, cell: request.cell,
      paragraph: request.paragraph, slide: request.slide });
  }
  if (view.title === 'Hopper terminal') return python('terminal.py', {});
  return null;
}

async function files(request) {
  if (request.path !== undefined && (typeof request.path !== 'string' || request.path.length > 1024)) {
    throw Error('Provide a path within the task home.');
  }
  const path = await realpath(resolve(home, request.path ?? '.'));
  if (path !== home && !path.startsWith(home + sep)) throw Error('Path is outside the task home.');
  const dir = await opendir(path);
  const items = [];
  for await (const entry of dir) {
    if (items.length >= 160) break;
    const stats = await lstat(resolve(path, entry.name));
    items.push({ name: compact(entry.name), type: entry.isDirectory() ? 'directory' : entry.isSymbolicLink() ? 'symlink' : 'file',
      size: stats.size });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  return { source: 'fs', path, view: items.map((row, index) =>
    (index + 1) + ' ' + row.type + ' ' + row.name + (row.type === 'file' ? ' (' + row.size + ' bytes)' : '')).join('\n'),
    stateFingerprint: digest(items), truncated: items.length === 160 };
}

const skillRoot = process.env.HOPPER_DESKTOP_SKILLS ?? '/home/hopper/.local/state/hopper/desktop-skills';
async function skill(method, request) {
  const view = await native({ method: 'observe', limit: 1 });
  if (!view.app) throw Error('Focus an app first.');
  const directory = resolve(skillRoot, digest(view.app));
  if (method === 'skill_get' && request.name === undefined) {
    const names = await readdir(directory).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    return { app: view.app, names: names.filter(name => /^[a-z][a-z0-9-]{0,55}\.json$/.test(name))
      .sort().slice(0, 60).map(name => name.slice(0, -5)) };
  }
  if (typeof request.name !== 'string' || !/^[a-z][a-z0-9-]{0,55}$/.test(request.name)) {
    throw Error('Provide a lowercase skill name with optional hyphens.');
  }
  const file = resolve(directory, request.name + '.json');
  if (method === 'skill_get') {
    const plan = JSON.parse(await readFile(file, 'utf8'));
    return { ...plan, sameWindow: plan.windowFingerprint === view.windowFingerprint,
      sameState: plan.stateFingerprint === view.stateFingerprint };
  }
  const { steps } = request;
  if (!Array.isArray(steps) || !steps.length || steps.length > 24 ||
      steps.some(step => typeof step !== 'string' || !step.trim() || step.length > 250)) {
    throw Error('Provide up to 24 short instructions. Refer to control labels.');
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const plan = { app: view.app, windowFingerprint: view.windowFingerprint, stateFingerprint: view.stateFingerprint, steps };
  await writeSkill(file, plan);
  return plan;
}

async function writeSkill(file, plan) {
  const temp = file + '.' + process.pid + '.' + requestId;
  await writeFile(temp, JSON.stringify(plan) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, file);
}

async function seedSkills(plans) {
  for (const { name, app, steps, stateFingerprint, windowFingerprint } of plans.slice(0, 60)) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,55}$/.test(name) ||
        typeof app !== 'string' || app.length > 260 || !Array.isArray(steps) || steps.length > 24 ||
        steps.some(step => typeof step !== 'string' || step.length > 250) ||
        ![stateFingerprint, windowFingerprint].every(value => /^[a-f0-9]{24}$/.test(value))) continue;
    const directory = resolve(skillRoot, digest(app));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeSkill(resolve(directory, name + '.json'), { app, steps, stateFingerprint, windowFingerprint });
  }
  return {};
}

async function dispatch(request) {
  const start = performance.now();
  if (request.method === 'observe') {
    const view = await native(request);
    if (view.error || request.nativeOnly === true) return view;
    try {
      const detail = await source(view, request);
      if (detail?.error) view.detailError = detail.error;
      if (detail?.view !== undefined) {
        const fingerprint = digest(detail.view);
        view.detail = { ...detail, stateFingerprint: fingerprint };
        if (request.detailFingerprint === fingerprint) delete view.detail.view;
      }
    } catch (error) {
      view.detailError = String(error.message).slice(0, 320);
    }
    view.observeMs = +(performance.now() - start).toFixed(3);
    return view;
  }
  if (request.method === 'files') return files(request);
  if (request.method === 'skill_seed') return seedSkills(request.plans);
  if (['skill_get', 'skill_save'].includes(request.method)) return skill(request.method, request);
  if (request.method === 'document') {
    const view = await native({ method: 'observe', limit: 1 });
    if (view.window !== request.window || !/libreoffice|soffice/.test(await commandLine(view.pid))) {
      throw Error('Refresh the focused LibreOffice window.');
    }
    const result = await python('documents.py', { ...request, title: view.title });
    const after = await native({ method: 'observe', limit: 1 });
    return { ...result, window: after.window, ...(request.op && result.view === undefined && { actMs: +(performance.now() - start).toFixed(3),
      verified: result.verified === true && after.window === view.window }) };
  }
  if (['act', 'confirm', 'metrics', 'crop', 'screenshot'].includes(request.method)) return native(request);
  throw Error('Unknown desktop method.');
}

const lines = createInterface({ input: process.stdin });
try {
  for await (const line of lines) {
    let request;
    let result;
    try {
      request = JSON.parse(line);
      result = await dispatch(request);
    } catch (error) {
      result = { error: String(error.message).slice(0, 400) };
    }
    delete result.requestId;
    process.stdout.write(JSON.stringify({ ...result, id: request?.rpcId }) + '\n');
  }
} finally {
  socket.destroy();
  for (const browser of browserConnections.values()) await browser.close().catch(() => {});
}
