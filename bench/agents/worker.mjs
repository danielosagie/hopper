import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { createHash, X509Certificate } from 'node:crypto';
import { createServer as createSocketServer } from 'node:net';
import { createInterface } from 'node:readline';
import { appendFileSync, closeSync, openSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { audit, cdpAddress, poll } from './audit.mjs';
import { apps, openReplay } from './replay.mjs';
import { robotsAdmission } from '../../src/robots.mjs';
import { openNetworkReplay } from './heldout-h12/network-replay.mjs';
import { showLocalResume, observeLocalResume, waitForResumeSetup } from './heldout-h12/greenhouse-resume.mjs';
import { checkedMutation, installMutation } from '../reliability/mutate-fixture.mjs';
import { geometryScene } from '../reliability/geometry-page.mjs';
import { visibleState } from '../reliability/dom-state.mjs';

const [tool, task, directory, dependencies, replayDirectory, chrome, socketPath, suite, mode] = process.argv.slice(2);
const { fixture } = await import(suite ? './' + suite + '/fixtures.mjs' : './fixtures.mjs');
const h12 = suite === 'heldout-h12' ? await import('./heldout-h12/tasks.mjs') : undefined;
const h12Task = h12?.tasks.find(entry => entry.id === task);
const experiment = tool === 'hopper' && ['mutation-replay', 'geometry-eval'].includes(mode);
let mutation, experimentUrl, delayRecorded;
const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(directory);
const nodeModules = tool === 'hopper' ? undefined : await realpath(join(dependencies, 'node_modules'));
const chromium = fileURLToPath(new URL('./chromium.sh', import.meta.url));
const stateDirectory = join(directory, 'hopper');
const children = [];
const dbus = { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent-benchmark-bus',
  DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=/nonexistent-benchmark-bus' };
Object.assign(process.env, dbus);
const record = event => appendFileSync(join(directory, 'audit.jsonl'), JSON.stringify(event) + '\n');

function start(command, args, { pipe = false, env = {}, log = 'browser.stderr' } = {}) {
  const stderr = openSync(join(directory, log), 'a');
  try {
    const child = spawn(command, args, {
      cwd: directory,
      stdio: [pipe ? 'pipe' : 'ignore', pipe ? 'pipe' : 'ignore', stderr],
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8', XDG_CONFIG_HOME: directory,
        XDG_CACHE_HOME: join(directory, 'cache'), DO_NOT_TRACK: '1', ...dbus, ...env },
    });
    children.push(child);
    return child;
  } finally { closeSync(stderr); }
}

function photopea() {
  return { type: 'text/html; charset=utf-8', body: `<!doctype html><title>Photopea</title>
    <style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>
    <iframe title="Photopea editor" src="https://www.photopea.com/#%7B%7D"></iframe><script>
    const editor = document.querySelector('iframe').contentWindow;
    let opened = false;
    window.addEventListener('message', event => {
      if (opened || event.source !== editor || event.origin !== 'https://www.photopea.com' || event.data !== 'done') return;
      opened = true;
      const image = Object.assign(document.createElement('canvas'), { width: 160, height: 100 });
      const graphics = image.getContext('2d');
      graphics.fillStyle = '#efd578';
      graphics.fillRect(0, 0, 160, 100);
      graphics.fillStyle = '#174da1';
      graphics.fillRect(6, 6, 48, 31);
      image.toBlob(async blob => editor.postMessage(await blob.arrayBuffer(), 'https://www.photopea.com'), 'image/png');
    });
    window.h4PhotopeaState = () => new Promise(resolve => {
      const frame = document.querySelector('iframe').contentWindow;
      const listener = event => {
        if (event.source !== frame || event.origin !== 'https://www.photopea.com' || typeof event.data !== 'string' || !event.data.startsWith('H4SIZE:')) return;
        window.removeEventListener('message', listener);
        resolve({ size: event.data.slice(7) });
      };
      window.addEventListener('message', listener);
      frame.postMessage('app.echoToOE("H4SIZE:" + app.activeDocument.width + "x" + app.activeDocument.height);', 'https://www.photopea.com');
      setTimeout(() => { window.removeEventListener('message', listener); resolve(null); }, 1500);
    });
    </script>` };
}

let server;
let browserAudit;
let relay;
async function main() {
  const interfaces = Object.keys(networkInterfaces());
  if (interfaces.length !== 1 || interfaces[0] !== 'lo') throw Error('The benchmark requires a loopback-only network namespace');
  const probe = await fetch('http://192.0.2.1/', { signal: AbortSignal.timeout(800) })
    .then(() => 'reachable', error => error.cause?.code ?? error.name);
  if (probe !== 'ENETUNREACH') throw Error('External route probe must fail with ENETUNREACH: ' + probe);
  record({ type: 'namespace', interfaces, outboundProbe: probe });

  const replay = await openReplay(replayDirectory);
  const captured = h12Task && JSON.parse(await readFile(join(replayDirectory, 'manifest.json'), 'utf8'));
  const learningTask = h12Task && mode === 'learn' && h12.trialTask(h12.capturedTask(h12Task, captured.status[task]), 0);
  const learningData = learningTask && h12.planData(learningTask);
  const recorded = captured?.network?.[task];
  const offline = recorded && openNetworkReplay(replayDirectory, recorded, record);
  const localResume = offline && tool === 'hopper' && task === 'greenhouse' && ['learn', 'replay'].includes(mode);
  const formOrigin = h12Task && new URL(captured.status?.[task]?.entry ?? h12Task.path).origin;
  async function delayDocument(url) {
    if (mutation?.kind !== 'delay' || delayRecorded || url !== experimentUrl) return;
    delayRecorded = true;
    const started = performance.now();
    await delay(mutation.enableAtMs);
    record({ type: 'fixture-mutation', task, id: mutation.id, kind: 'delay', requestedMs: mutation.enableAtMs,
      before: 0, after: performance.now() - started });
  }
  async function serve(request, response) {
    const tls = request.socket.encrypted;
    const url = new URL(request.url, tls ? apps.photopea.source : 'http://' + request.headers.host);
    const write = !['GET', 'HEAD'].includes(request.method) || request.headers['content-length'] > 0 ||
      request.headers['transfer-encoding'] || url.pathname === '/commit';
    if (write) {
      record({ type: 'write-denied', method: request.method, url: url.href });
      request.resume();
      response.writeHead(405).end();
      return;
    }
    try {
      const mirror = tls ? new URL(url.pathname + url.search, apps.photopea.mirror) : url;
      if (request.headers['sec-fetch-dest'] === 'document') await delayDocument(url.href);
      const source = !tls && url.origin === apps.photopea.mirror && url.pathname === '/photopea/' ? photopea() :
        await fixture(mirror) ?? await replay(mirror.origin === apps.excalidraw.mirror && mirror.pathname === '/excalidraw/' ?
          new URL('/', mirror) : mirror);
      if (!source) {
        if (h12Task) record({ type: 'replay-miss', method: request.method, url: url.href, reason: 'no exact recorded response' });
        response.writeHead(404).end();
        return;
      }
    if (request.headers['sec-fetch-dest'] === 'document' || request.headers['sec-fetch-dest'] === 'iframe' ||
        h12Task?.category === 'search' && request.headers.accept?.includes('text/html')) {
        record({ type: 'visit', url: url.href });
      }
      response.writeHead(200, { 'Content-Type': source.type, 'Cache-Control': 'no-store' });
      const body = tls && /^(text\/|application\/(javascript|json))/i.test(source.type)
        ? source.body.toString().replaceAll(apps.photopea.mirror, apps.photopea.source) : source.body;
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      record({ type: 'fixture-error', detail: error.message });
      response.writeHead(500).end();
    }
  }
  function guardUpgrades(listener) {
    listener.on('upgrade', (request, socket) => {
      record({ type: 'write-denied', method: 'UPGRADE', url: request.url });
      socket.destroy();
    });
  }
  const http = createServer(serve);
  guardUpgrades(http);
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(8765, '0.0.0.0', resolve);
  });
  const photopeaArgs = [];
  let https;
  if (task === 'photopea' || task === 'views') {
    const [cert, key] = await Promise.all([readFile(join(replayDirectory, 'photopea.crt')), readFile(join(replayDirectory, 'photopea.key'))]);
    https = createSecureServer({ cert, key }, serve);
    guardUpgrades(https);
    await new Promise((resolve, reject) => {
      https.once('error', reject);
      https.listen(443, '127.0.0.4', resolve);
    });
    const digest = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    process.env.H4_PHOTOPEA_CERT_PIN = digest;
    photopeaArgs.push('--host-resolver-rules=MAP www.photopea.com 127.0.0.4', '--ignore-certificate-errors-spki-list=' + digest);
  }
  await mkdir(join(directory, 'cache'), { recursive: true });

  let extension;
  let command;
  let args;
  let env = {};
  if (tool === 'hopper') {
    // Chromium's singleton socket has a short path limit. Receipts stay in directory.
    process.env.TMPDIR = '/tmp';
    process.env.XDG_CONFIG_HOME = directory;
    process.env.XDG_CACHE_HOME = join(directory, 'cache');
    process.env.HOPPER_CHROMIUM = chromium;
    process.env.H4_CHROMIUM = chrome;
    const [{ startServer }, { playwrightBrowser }] = await Promise.all([
      import('../../server/index.mjs'), import('../../server/browser-adapter.mjs'),
    ]);
    const admit = robotsAdmission();
    const photopeaReplay = raw => {
      const url = new URL(raw);
      if (url.origin === apps.photopea.source) return replay(new URL(url.pathname + url.search, apps.photopea.mirror));
    };
    const archive = offline ? { ...offline, async read(method, url) {
      if (method === 'GET') await delayDocument(url);
      return offline.read(method, url);
    } } : (https && { async read(method, url) {
      if (!['GET', 'HEAD'].includes(method)) return;
      const resource = await photopeaReplay(url);
      if (resource) return { status: 200, headers: { 'content-type': resource.type },
        body: method === 'HEAD' ? Buffer.alloc(0) : resource.body };
    } });
    server = await startServer({ directory: stateDirectory, port: 0, migrate: false,
      admitNavigation: async url => {
        if (offline) {
          if (!offline.has('GET', url)) throw Error('Offline document missing');
          return { replay: true };
        }
        return archive && await photopeaReplay(url) ? { replay: true } : admit(url);
      },
      browser: () => playwrightBrowser({ startupTimeout: 150000, archive,
        ...((localResume || experiment) && { async preparePage({ context }) {
          if (localResume) await context.addInitScript(showLocalResume);
          if (mutation && mutation.kind !== 'delay') {
            await context.addInitScript(installMutation, { task, url: experimentUrl, mutation });
          }
        } }),
        ...(localResume && { replayReady: page => waitForResumeSetup(page, offline) }),
      }) });
    command = process.execPath;
    args = [join(root, 'cli/hopper.mjs'), 'mcp', '--no-model', '--legacy-tools'];
    env = { HOPPER_URL: server.url, HOPPER_HOME: stateDirectory };
  } else {
    const profile = await mkdtemp(join(directory, 'chromium-profile-'));
    const launchArgs = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-breakpad', '--disable-crash-reporter', '--disable-dev-shm-usage', '--no-first-run',
      '--no-default-browser-check', '--disable-background-networking', '--disable-quic', '--disable-sync',
      '--password-store=basic', '--use-mock-keychain', '--window-size=1280,800', '--remote-debugging-port=9222',
      '--user-data-dir=' + profile];
    if (tool === 'playwriter') {
      env = { PLAYWRITER_LOG_FILE_PATH: join(directory, 'relay.log'),
        PLAYWRITER_CDP_LOG_FILE_PATH: join(directory, 'relay-cdp.jsonl') };
      Object.assign(process.env, env);
      const packageModule = name => pathToFileURL(join(nodeModules, 'playwriter/dist', name + '.js')).href;
      const [{ startPlayWriterCDPRelayServer }, { createFileLogger }] = await Promise.all([
        import(packageModule('cdp-relay')), import(packageModule('create-logger')),
      ]);
      relay = await startPlayWriterCDPRelayServer({ host: '127.0.0.1', port: 19988, logger: createFileLogger(),
        sessionCounterFile: join(directory, 'session-counter') });
      const extensionPath = await realpath(join(nodeModules, 'playwriter/dist/extension'));
      extension = JSON.parse(await readFile(join(extensionPath, 'manifest.json'), 'utf8'));
      launchArgs.push('--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath);
      command = process.execPath;
      const module = pathToFileURL(join(nodeModules, 'playwriter/dist/mcp.js')).href;
      const marker = JSON.stringify(join(directory, 'mcp-ready'));
      args = ['--input-type=module', '--eval', 'import { writeFileSync } from "node:fs"; ' +
        'import { startMcp } from ' + JSON.stringify(module) + '; ' +
        'await startMcp(); writeFileSync(' + marker + ', "")'];
    } else if (tool === 'playwright') {
      command = process.execPath;
      args = [join(nodeModules, '@playwright/mcp/cli.js'), '--cdp-endpoint', cdpAddress,
        '--viewport-size', '1280x800', '--caps', 'vision', '--output-dir', directory];
    } else {
      throw Error('Unknown tool ' + tool);
    }
    start(chrome, [...launchArgs, ...photopeaArgs, 'about:blank']);
  }
  browserAudit = await audit(record, { watchSubmit: Boolean(h12Task), archive: offline, intercept: tool !== 'hopper' });
  if (tool === 'playwriter') {
    const readStatus = async () => {
      const response = await fetch('http://127.0.0.1:19988/extension/status', { signal: AbortSignal.timeout(1000) });
      const value = await response.json();
      return value.connected && value;
    };
    let status = await readStatus().catch(() => false);
    if (!status) {
      const extensionId = createHash('sha256').update(Buffer.from(extension.key, 'base64')).digest('hex')
        .slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
      const closeWelcome = await browserAudit.wakeExtension(extensionId);
      try { status = await poll(readStatus, 120000); } finally { await closeWelcome(); }
    }
    record({ type: 'extension-connected', version: extension.version, relayConnected: status.connected });
  }
  const toolProcess = start(command, args, { pipe: true, env, log: 'mcp.stderr' });
  const closed = new Promise(resolve => toolProcess.once('close', resolve));
  toolProcess.stdin.on('error', () => {});
  if (tool === 'playwriter') {
    try {
      await Promise.race([
        poll(async () => {
          await readFile(join(directory, 'mcp-ready'));
          return true;
        }, h12Task ? 240000 : 120000),
        closed.then(code => { throw Error('Playwriter MCP exited during startup: ' + code); }),
      ]);
    } catch (error) {
      throw Error('Playwriter MCP startup: ' + error.message);
    }
  }
  const hub = createSocketServer();
  const connected = new Promise(resolve => hub.once('connection', resolve));
  await new Promise((resolve, reject) => {
    hub.once('error', reject);
    hub.listen(socketPath, resolve);
  });
  await writeFile(join(directory, 'worker-ready'), '');
  const channel = await connected;
  hub.close();
  channel.on('error', () => {});
  const pending = new Map();
  const input = createInterface({ input: channel, crlfDelay: Infinity });
  input.on('line', line => {
    const request = JSON.parse(line);
    if ((mode === 'replay' && h12Task && tool === 'hopper' || experiment) && request.method === 'benchmark/close') {
      void server.service.closeSession(request.params.sessionId).then(
        () => channel.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: null }) + '\n'),
        error => channel.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { message: error.message } }) + '\n'),
      );
      return;
    }
    if (experiment && request.method === 'benchmark/configure') {
      let response;
      try {
        const url = new URL(request.params.url);
        if (formOrigin ? url.origin !== formOrigin :
          url.protocol !== 'http:' || !/^127\.0\.0\.\d+$/.test(url.hostname) || url.port !== '8765') {
          throw Error('Expected a URL belonging to this offline fixture.');
        }
        mutation = request.params.mutation == null ? null : checkedMutation(task, request.params.mutation);
        experimentUrl = url.href;
        delayRecorded = false;
        response = { result: null };
      } catch (error) { response = { error: { message: error.message } }; }
      channel.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...response }) + '\n');
      return;
    }
    if (experiment && ['benchmark/readback', 'benchmark/geometry'].includes(request.method)) {
      const read = request.method === 'benchmark/geometry' ? geometryScene : visibleState;
      const requested = experimentUrl ? browserAudit.readPage(new URL(experimentUrl).origin, read) :
        Promise.reject(Error('Configure the offline fixture before reading its state.'));
      void requested.then(
        result => channel.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n'),
        error => channel.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { message: error.message } }) + '\n'),
      );
      return;
    }
    if (request.method === 'tools/call') {
      record({ type: 'tool-call', ...request.params });
      pending.set(request.id, request.params.name);
      if (learningData && request.params.name === 'hopper_code' && typeof request.params.arguments?.code === 'string') {
        request.params.arguments.code = 'const data = ' + JSON.stringify(learningData) + ';\n' + request.params.arguments.code;
      }
    }
    toolProcess.stdin.write(JSON.stringify(request) + '\n');
  });
  input.once('close', () => toolProcess.stdin.end());
  const output = createInterface({ input: toolProcess.stdout, crlfDelay: Infinity });
  for await (const line of output) {
    const response = JSON.parse(line);
    const name = pending.get(response.id);
    if (name) {
      pending.delete(response.id);
      const cache = name === 'hopper_run' && (() => {
        try { return JSON.parse(response.result.content[0].text).data?.cache; } catch { return undefined; }
      })();
      record({ type: 'tool-result', name, error: Boolean(response.error || response.result?.isError), ...(cache && { cache }) });
      if (task === 'excalidraw' || task === 'photopea') {
        if (task === 'excalidraw') await delay(450); // Let the editor persist its debounced scene.
        await browserAudit.appState(task);
      }
      if (h12Task && h12Task.category !== 'search') {
        await browserAudit.observeForm(task, formOrigin, h12.formObservation, localResume ? observeLocalResume : undefined);
      }
    }
    channel.write(line + '\n');
  }
  input.close();
  channel.end();
  const status = await closed;
  await server?.close();
  server = undefined;
  if (status) process.exitCode = status;
  await writeFile(join(directory, 'worker-done'), '');
  http.close();
  https?.close();
}
process.stdout.on('error', error => { if (error.code !== 'EPIPE') throw error; });
try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  browserAudit?.close();
  relay?.close();
  await server?.close();
  for (const child of children) child.kill();
  process.exit(process.exitCode ?? 0);
}
