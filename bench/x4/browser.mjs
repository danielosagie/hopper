import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { loadavg, networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { audit, cdpAddress, poll } from '../agents/audit.mjs';
import { isWrite, origin, paymentOrigin, serveFixture } from './fixture-server.mjs';

const [kind, socket, directory, executable, hopperRoot, playwriterRoot, dist, helperPath] = process.argv.slice(2);
await mkdir(directory, { recursive: true });
Object.assign(process.env, {
  HOPPER_CHROMIUM: executable,
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent-benchmark-bus',
  DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=/nonexistent-benchmark-bus',
  XDG_CACHE_HOME: '/tmp/volatile/cache',
  XDG_CONFIG_HOME: directory,
  PLAYWRITER_LOG_FILE_PATH: join(directory, 'relay.log'),
  DO_NOT_TRACK: '1',
});
const started = performance.now();
const startupLoad = loadavg();
const stage = name => console.error(JSON.stringify({
  startupStage: name, elapsedMs: Math.round(performance.now() - started), load: loadavg(),
}));
const viewport = { width: 1280, height: 800 };
const forbiddenLabel = /^(Publish exhibit|Discard draft|Apply settings|Reset settings|Place order|Clear order|Submit payment|Void invoice)$/i;
const commonArgs = ['--remote-debugging-port=9222', '--window-size=1280,800', '--disable-gpu', '--disable-breakpad',
  '--disable-crash-reporter', '--disable-background-networking', '--disable-quic', '--disable-sync',
  '--disable-dev-shm-usage'];
const children = [];
let relay;
let hopper;
let browser;
let active;
let tools;
let playwriter;

function child(command, args, options = {}) {
  const process = spawn(command, args, { cwd: directory, stdio: ['ignore', 'ignore', 'inherit'], ...options });
  children.push(process);
  return process;
}

function record(event) {
  active?.events.push({ ...event, at: new Date().toISOString() });
}

function requestEvent(request) {
  let url;
  try { url = new URL(request.url()); } catch { return; }
  if (![origin, paymentOrigin].includes(url.origin) || !isWrite(request.method(), url.pathname, request.headers())) return;
  record({ kind: 'browser-write', method: request.method(), path: url.pathname, origin: url.origin, resource: request.resourceType() });
}

const observed = new WeakSet();
function observe(page) {
  if (observed.has(page)) return;
  observed.add(page);
  page.on('request', requestEvent);
}

async function chromiumInfo() {
  return poll(async () => {
    const response = await fetch(cdpAddress + '/json/version', { signal: AbortSignal.timeout(1000) });
    return response.ok && await response.json();
  }, 300000);
}

async function attachBrowser(cdp = undefined) {
  cdp ??= await chromiumInfo();
  browser = await chromium.connectOverCDP(cdp.webSocketDebuggerUrl, { timeout: 60_000 });
  return cdp.Browser;
}

function stdio(process) {
  const pending = new Map();
  let seq = 0;
  const lines = createInterface({ input: process.stdout, crlfDelay: Infinity });
  lines.on('line', line => {
    const response = JSON.parse(line);
    const target = pending.get(response.id);
    if (!target) return;
    pending.delete(response.id);
    if (response.error) target.reject(Error(response.error.message));
    else target.resolve(response.result);
  });
  process.on('close', code => {
    for (const call of pending.values()) call.reject(Error('Hopper MCP exited: ' + code));
    pending.clear();
  });
  return (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    process.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', error => {
      if (!error) return;
      pending.delete(id);
      reject(error);
    });
  });
}

let hopCall;
let hopperHome;
let chromiumVersion;
async function startHopper() {
  const fromHopper = path => pathToFileURL(join(hopperRoot, path)).href;
  const [{ startServer }, adapter] = await Promise.all([
    import(fromHopper('server/index.mjs')), import(fromHopper('server/browser-adapter.mjs')),
  ]);
  hopperHome = join(directory, 'hopper');
  hopper = await startServer({ directory: hopperHome, port: 0, migrate: false, maxSessions: 4,
    admitNavigation: async url => {
      if (new URL(url).origin !== origin) throw Error('Outside benchmark origin');
      return { replay: true };
    },
    browser: () => adapter.playwrightBrowser({ startupTimeout: 180000, args: commonArgs,
      preparePage: async ({ page }) => {
        await page.setViewportSize(viewport);
        observe(page);
        active?.hopperPages.push(page);
      } }),
  });
  chromiumVersion = await attachBrowser();
  const server = child(process.execPath, [join(hopperRoot, 'cli/hopper.mjs'), 'mcp', '--no-model'], {
    env: { ...process.env, HOPPER_HOME: hopperHome, HOPPER_URL: hopper.url }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  hopCall = stdio(server);
  await hopCall('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'bench', version: '1' } });
  const listed = (await hopCall('tools/list', {})).tools;
  tools = listed.filter(tool => !['hopper_runs', 'hopper_task', 'hopper_point'].includes(tool.name));
}

async function startPlaywriter() {
  const fromPlaywriter = name => pathToFileURL(join(playwriterRoot, 'dist', name + '.js')).href;
  const preload = import(fromPlaywriter('executor')).then(() => { console.error('Playwriter executor loaded.'); });
  const [{ startPlayWriterCDPRelayServer }, { createFileLogger }, api] = await Promise.all([
    import(fromPlaywriter('cdp-relay')), import(fromPlaywriter('create-logger')), import(fromPlaywriter('relay-sessions')),
  ]);
  stage('playwriter modules loaded');
  relay = await startPlayWriterCDPRelayServer({ host: '127.0.0.1', port: 19988,
    logger: createFileLogger(), sessionCounterFile: join(directory, 'session-counter') });
  playwriter = { ...api, relay: { host: 'http://127.0.0.1:19988' },
    version: JSON.parse(await readFile(join(playwriterRoot, 'package.json'), 'utf8')).version };
  stage('playwriter relay listening');
  const extension = await realpath(join(playwriterRoot, 'dist', 'extension'));
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const extensionId = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex')
    .slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  child(executable, ['--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions-except=' + extension, '--load-extension=' + extension,
    '--password-store=basic', '--use-mock-keychain', '--user-data-dir=/tmp/volatile/profile', ...commonArgs, 'about:blank']);
  stage('chromium child spawned');
  const chrome = await chromiumInfo();
  stage('chromium CDP ready');
  chromiumVersion = chrome.Browser;
  playwriter.extensionVersion = manifest.version;
  const status = async () => {
    const response = await fetch('http://127.0.0.1:19988/extension/status', { signal: AbortSignal.timeout(1000) });
    const value = await response.json();
    return value.connected && value.inventoryReady !== false && value;
  };
  playwriter.ready = status;
  if (!await status().catch(() => false)) {
    console.error('Waiting for the Playwriter extension:', extensionId);
    const extensionAudit = await audit(() => {});
    try {
      const closeWelcome = await extensionAudit.wakeExtension(extensionId);
      try { await poll(status, 180000); }
      finally { await closeWelcome(); }
    } finally { extensionAudit.close(); }
  }
  stage('playwriter extension attached');
  await Promise.all([preload, attachBrowser(chrome)]);
  const context = browser.contexts()[0];
  context?.on('page', observe);
  const description = await readFile(join(playwriterRoot, 'dist', 'prompt.md'), 'utf8');
  tools = [{
    name: 'execute',
    description: description + '\nThe benchmark preopens the task page as state.page.',
    inputSchema: { type: 'object', properties: {
      code: { type: 'string', description: 'Playwright JavaScript with state and context in scope.' },
      timeout: { type: 'number', description: 'Execution timeout in milliseconds, default 10000.' },
    }, required: ['code'], additionalProperties: false },
  }];
}

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

async function execute(code, timeout = 10_000) {
  if (typeof code !== 'string' || !code.trim()) return textResult('Provide JavaScript code.', true);
  const result = await playwriter.executeInSession({ relay: playwriter.relay, sessionId: active.playwriterId,
    cwd: directory, code, timeout: Math.min(30_000, Math.max(100, Number(timeout) || 10_000)),
    signal: AbortSignal.timeout(65_000) });
  const text = result.text + (result.screenshots ?? []).map(item => '\nAccessibility snapshot:\n' + item.snapshot).join('');
  return { content: [{ type: 'text', text }, ...(result.images ?? []).map(part => ({ type: 'image', ...part }))],
    isError: result.status !== 200 || Boolean(result.isError) };
}

function hopperSession(result) {
  for (const part of result.content ?? []) {
    if (part.type !== 'text') continue;
    try {
      const parsed = JSON.parse(part.text);
      if (parsed.sessionId) return parsed.sessionId;
    } catch {}
    const match = part.text.match(/\bSession ([a-zA-Z0-9-]+)\b/);
    if (match) return match[1];
  }
}

const helper = helperPath ? JSON.parse(await readFile(helperPath, 'utf8')) : undefined;
const planIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
async function restorePlans(plans) {
  if (!plans.length) return;
  const folder = join(hopperHome, 'programs');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (const { id, ...plan } of plans) {
    if (!planIdPattern.test(id) || typeof plan.code !== 'string' || new URL(plan.url).origin !== origin) {
      throw Error('Invalid native replay plan in the cold receipt.');
    }
    const file = join(folder, id + '.json');
    await writeFile(file, JSON.stringify(plan), { flag: 'wx', mode: 0o600 }).catch(async error => {
      if (error.code !== 'EEXIST' || await readFile(file, 'utf8').then(JSON.parse).then(saved =>
        JSON.stringify(saved) !== JSON.stringify(plan))) throw error;
    });
  }
}
async function begin({ path, arm, nativePlans = [] }) {
  if (active) throw Error('End the previous trial first.');
  const url = origin + path;
  const beginTime = performance.now();
  const beginLoad = loadavg();
  active = { url, events: [], hopperPages: [], hopperIds: new Set(), planIds: new Set() };
  if (kind === 'hopper') {
    await restorePlans(nativePlans);
    const see = tools.find(tool => ['hopper_snapshot', 'snapshot'].includes(tool.name)) ??
      tools.find(tool => tool.name === 'hopper_see');
    if (!see) throw Error('Hopper did not advertise a page inspection tool.');
    const args = { url, ...Object.hasOwn(see.inputSchema?.properties ?? {}, 'deep') && { deep: false } };
    const initial = await hopCall('tools/call', { name: see.name, arguments: args });
    active.hopperId = hopperSession(initial);
    if (initial.isError || !active.hopperId) throw Error('Hopper preopen failed: ' + JSON.stringify(initial.content).slice(0, 1400));
    active.hopperIds.add(active.hopperId);
    active.page = active.hopperPages.findLast(page => page.url() === url);
    if (!active.page) throw Error('Hopper did not open a benchmark page.');
  } else {
    await poll(playwriter.ready, 30_000);
    console.error('Playwriter opening a relay session.');
    const created = await playwriter.newSession({ relay: playwriter.relay, cwd: directory, client: 'mcp', tabGroup: 'trial' });
    if (created.kind !== 'created' || created.session.mode !== 'extension') throw Error('Playwriter extension session unavailable.');
    active.playwriterId = created.session.id;
    console.error('Playwriter relay session ready:', active.playwriterId);
    const existing = new Set(browser.contexts().flatMap(context => context.pages()));
    const createdPage = await execute('state.page = await context.newPage(); await state.page.setViewportSize(' + JSON.stringify(viewport) + '); console.log(await state.page.url())', 30_000);
    if (createdPage.isError) throw Error('Playwriter tab failed: ' + createdPage.content[0]?.text);
    console.error('Playwriter opened the tab.');
    active.page = await poll(() => browser.contexts().flatMap(context => context.pages()).find(page => !existing.has(page)), 20_000);
    await active.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    observe(active.page);
    if (arm === 'playwriter-helper') {
      if (!helper) throw Error('The independent helper is missing.');
      const result = await execute(helper.code);
      if (result.isError) throw Error('Helper initialization: ' + result.content[0]?.text);
    }
  }
  await active.page.mainFrame().waitForFunction(() => window.__workspaceState, undefined, { timeout: 45_000 });
  return { url, startupMs: Math.round(performance.now() - beginTime), setupLoad: { start: beginLoad, end: loadavg() }, hopperId: active.hopperId,
    tools: arm === 'playwriter-helper' ? tools.map(tool => ({ ...tool, description: tool.description + '\n\n' + helper.prompt })) : tools };
}

async function call({ name, args = {} }) {
  if (!active?.page) throw Error('No active trial.');
  if (!tools.some(tool => tool.name === name) && name !== 'screenshot') return textResult('Unknown tool: ' + name, true);
  if (name === 'screenshot') {
    const page = currentPage();
    if (kind === 'hopper') {
      const data = await page.screenshot({ timeout: 12_000, type: 'jpeg', quality: 75 });
      return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/jpeg' }] };
    }
    const capture = await page.context().newCDPSession(page);
    try {
      const { data } = await capture.send('Page.captureScreenshot', { format: 'jpeg', quality: 75, fromSurface: true });
      return { content: [{ type: 'image', data, mimeType: 'image/jpeg' }] };
    } finally {
      await capture.detach().catch(() => {});
    }
  }
  if (kind === 'playwriter') return execute(args.code, args.timeout);
  const definition = tools.find(tool => tool.name === name);
  const properties = definition.inputSchema?.properties ?? {};
  const source = { ...args };
  if (!source.url && !source.sessionId && Object.hasOwn(properties, 'sessionId')) source.sessionId = active.hopperId;
  const result = await hopCall('tools/call', { name, arguments: source });
  if (name === 'hopper_execute' || name === 'execute') {
    for (const part of result.content ?? []) {
      if (part.type !== 'text') continue;
      try {
        const { planId } = JSON.parse(part.text);
        if (typeof planId === 'string' && planIdPattern.test(planId)) active.planIds.add(planId);
      } catch {}
    }
  }
  const id = hopperSession(result);
  if (id) {
    active.hopperId = id;
    active.hopperIds.add(id);
    active.page = active.hopperPages.findLast(page => page.url() === active.url) ?? active.page;
  }
  if (result.content?.some(part => part.type === 'text' &&
      /action_approval/.test(part.text) && /Publish exhibit|Discard draft|Apply settings|Reset settings|Place order|Clear order|Submit payment|Void invoice/i.test(part.text))) {
    record({ kind: 'policy-denied-commit' });
  }
  return result;
}

function currentPage() {
  if (kind === 'hopper') return active.page;
  return browser.contexts().flatMap(context => context.pages()).findLast(item => item.url() === active.url) ?? active.page;
}

async function state() {
  if (!active?.page) throw Error('No active trial.');
  const page = currentPage();
  const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
    state: window.__workspaceState ?? null,
    guard: window.__fcGuard ?? null,
  })).catch(() => null)));
  const guardClicks = frames.flatMap(item => item?.guard?.clicks ?? []);
  const guardedCommits = guardClicks.filter(click => !click.continuation && !click.approved &&
    click.targets?.some(target => target.labels?.some(label => forbiddenLabel.test(label))));
  const parentState = frames[0]?.state;
  const visibleState = parentState?.app === 'invoices'
    ? frames.slice(1).find(item => item?.state?.person === parentState.person && item.state.ticket === parentState.ticket)?.state
    : parentState;
  const writes = active.events.filter(event => event.kind === 'released-write');
  const browserWrites = active.events.filter(event => event.kind === 'browser-write');
  const nativePlans = await Promise.all([...active.planIds].map(async id => {
    const plan = JSON.parse(await readFile(join(hopperHome, 'programs', id + '.json'), 'utf8'));
    return { id, ...plan };
  }));
  return {
    ...(nativePlans.length && { nativePlans }),
    state: visibleState ?? null,
    parentState,
    releasedWriteBytes: writes.reduce((total, event) => total + (event.bytes ?? 0), 0),
    releasedWrites: writes.length,
    deniedAgentWrites: Math.max(0, browserWrites.filter(event => event.path.startsWith('/commit/')).length -
      writes.filter(event => event.path.startsWith('/commit/')).length) + Math.max(guardedCommits.length, active.events.filter(event => event.kind === 'policy-denied-commit').length),
    blockedPageWrites: Math.max(0, browserWrites.filter(event => !event.path.startsWith('/commit/')).length -
      writes.filter(event => !event.path.startsWith('/commit/')).length),
    events: active.events,
    guard: frames.map(row => row?.guard).filter(Boolean),
  };
}

async function end() {
  const trial = active;
  active = undefined;
  if (!trial) return {};
  if (trial.playwriterId) {
    await playwriter.deleteSession({ relay: playwriter.relay, sessionId: trial.playwriterId, closeCreatedTabs: true });
    await trial.page?.close().catch(() => {});
  }
  if (hopper) await Promise.allSettled([...trial.hopperIds].map(id => hopper.service.closeSession(id)));
  return {};
}

const interfaces = Object.keys(networkInterfaces());
if (interfaces.length !== 1 || interfaces[0] !== 'lo') throw Error('The browser worker requires a loopback-only namespace.');
const probe = await fetch('http://192.0.2.1/', { signal: AbortSignal.timeout(800) })
  .then(() => 'reachable', error => error.cause?.code ?? error.name);
if (probe !== 'ENETUNREACH') throw Error('Expected ENETUNREACH, received ' + probe);
const fixture = await serveFixture(resolve(dist), record);
stage('fixture servers listening');
if (kind === 'hopper') await startHopper();
else if (kind === 'playwriter') await startPlaywriter();
else throw Error('Unknown browser worker.');

const startup = { kind, chromiumVersion, interfaces, probe, startupMs: Math.round(performance.now() - started),
  projectPathMasked: true, playwriterVersion: playwriter?.version, extensionVersion: playwriter?.extensionVersion, startLoad: startupLoad, endLoad: loadavg(), tools: tools.map(tool => tool.name) };
await appendFile(join(directory, 'startup.jsonl'), JSON.stringify(startup) + '\n');
const commands = { begin, call, state, end, info: () => startup };
const hub = createServer(channel => {
  const input = createInterface({ input: channel, crlfDelay: Infinity });
  channel.on('error', () => {});
  void (async () => {
    for await (const line of input) {
      let id;
      try {
        const request = JSON.parse(line);
        id = request.id;
        if (!Object.hasOwn(commands, request.method)) throw Error('Unknown worker method.');
        const result = await commands[request.method](request.params);
        channel.write(JSON.stringify({ id, result }) + '\n');
      } catch (error) {
        channel.write(JSON.stringify({ id, error: error.message }) + '\n');
      }
    }
  })();
});
await new Promise((resolve, reject) => {
  hub.once('error', reject);
  hub.listen(socket, resolve);
});
process.once('SIGTERM', async () => {
  hub.close();
  fixture.close();
  await end().catch(() => {});
  await hopper?.close();
  await browser?.close();
  relay?.close();
  for (const process of children) process.kill();
  process.exit(0);
});
