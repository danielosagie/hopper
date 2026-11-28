import { spawn } from 'node:child_process';
import { createServer as createHttpServer, request } from 'node:http';
import { createConnection, createServer as createSocketServer } from 'node:net';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../server/index.mjs';
import { playwrightBrowser } from '../../server/browser-adapter.mjs';
import { benchmarkCommitAllowlist } from '../../server/benchmark-navigation.mjs';
import { connect } from '../../cli/runtime.mjs';

const [directory, sockets] = process.argv.slice(2);
const spec = JSON.parse(await readFile(join(directory, 'worker.json'), 'utf8'));
const { origins, dataset, site, upstream, python, startUrl, requireLogin, env, recordVideo, visionPort } = spec;
const policy = benchmarkCommitAllowlist(origins);
const state = join(directory, 'hopper');
const cli = fileURLToPath(new URL('../../cli/hopper.mjs', import.meta.url));
const official = fileURLToPath(new URL('./official.py', import.meta.url));
process.env.XDG_CACHE_HOME = join(directory, 'cache');
process.env.XDG_CONFIG_HOME = directory;
process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=' + join(sockets, 'no-dbus');
process.env.DBUS_SYSTEM_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;
if (visionPort) process.env.HOPPER_VISION_URL = 'http://127.0.0.1:' + visionPort;
await mkdir(state, { recursive: true });
const probe = await fetch('http://192.0.2.1/', { signal: AbortSignal.timeout(1200) })
  .then(() => 'reachable', error => error.cause?.code);
if (probe !== 'ENETUNREACH') throw Error('External route probe returned ' + probe);

function listen(server, ...args) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(...args, resolve);
  });
}
function forward(socket, to) {
  const peer = createConnection(join(sockets, to + '.sock'));
  socket.on('error', () => peer.destroy());
  peer.on('error', () => socket.destroy());
  socket.pipe(peer);
  peer.pipe(socket);
}
const relays = [];
for (const port of origins.map(origin => Number(new URL(origin).port))) {
  const relay = createSocketServer(socket => forward(socket, port));
  await listen(relay, port, '127.0.0.1');
  relays.push(relay);
}

let localVisionCalls = 0;
if (visionPort) {
  const vision = createHttpServer((incoming, outgoing) => {
    if (incoming.method !== 'POST' || incoming.url !== '/v1/chat/completions') {
      incoming.resume();
      outgoing.writeHead(403).end();
      return;
    }
    localVisionCalls++;
    proxyRequest(incoming, outgoing, visionPort, incoming.url);
  });
  await listen(vision, visionPort, '127.0.0.1');
  relays.push(vision);
}

const proxy = createHttpServer((incoming, outgoing) => {
  const url = policy.url(incoming.url);
  if (!url || incoming.headers.host !== url.host) {
    incoming.resume();
    outgoing.writeHead(403).end();
    return;
  }
  proxyRequest(incoming, outgoing, url.port, url.pathname + url.search);
});

function proxyRequest(incoming, outgoing, port, path) {
  const headers = { ...incoming.headers };
  delete headers['proxy-connection'];
  delete headers['proxy-authorization'];
  const upstream = request({ socketPath: join(sockets, port + '.sock'),
    path, method: incoming.method, headers }, response => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.on('error', () => outgoing.destroy());
    response.pipe(outgoing);
  });
  upstream.on('error', () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
  outgoing.on('close', () => upstream.destroy());
  incoming.pipe(upstream);
}
proxy.on('connect', (_request, socket) => socket.destroy());
proxy.on('upgrade', (_request, socket) => socket.destroy());
await listen(proxy, 0, '127.0.0.1');

function judge(command, args, input) {
  return new Promise((resolve, reject) => {
    const subprocess = spawn(python, [official, command, ...args], { cwd: upstream,
      env: { ...process.env, ...env, DATASET: dataset, PYTHONPATH: upstream, HF_HUB_OFFLINE: '1',
        // VisualWebArena constructs its OpenAI client at import time, even for deterministic evaluators.
        ...(dataset === 'visualwebarena' && { OPENAI_API_KEY: 'unconfigured', OPENAI_BASE_URL: 'http://127.0.0.1:1/v1' }),
        PYTHONUNBUFFERED: '1' },
      stdio: ['pipe', 'pipe', 'pipe'], timeout: command === 'account' ? 30000 : 180000 });
    let stdout = '';
    let stderr = '';
    subprocess.stdout.on('data', data => { stdout += data; });
    subprocess.stderr.on('data', data => { stderr += data; });
    subprocess.stdin.on('error', () => {});
    subprocess.stdin.end(input === undefined ? undefined : JSON.stringify(input));
    subprocess.once('error', reject);
    subprocess.once('close', (code, signal) => {
      if (code || signal) reject(Error((stderr || stdout || String(signal)).slice(-3000)));
      else {
        try { resolve(JSON.parse(stdout.trim().split('\n').at(-1))); }
        catch (error) { reject(error); }
      }
    });
  });
}

let scoredPage;
let recordingStart;
async function preparePage({ page }) {
  scoredPage = page;
  recordingStart = Date.now();
  if (!requireLogin) return;
  const account = await judge('account', [site]);
  const origin = policy.url(startUrl).origin;
  const login = async (path, username, password, button) => {
    await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await username.fill(account.username, { timeout: 9000 });
    await password.fill(account.password, { timeout: 9000 });
    await button.click({ timeout: 9000 });
    await password.waitFor({ state: 'hidden', timeout: 15000 });
  };
  if (site === 'shopping_admin') await login('/admin', page.getByPlaceholder('user name'),
    page.getByPlaceholder('password'), page.getByRole('button', { name: 'Sign in', exact: true }));
  else if (site === 'gitlab') await login('/users/sign_in', page.getByTestId('username-field'),
    page.getByTestId('password-field'), page.getByTestId('sign-in-button'));
  else if (site === 'reddit') await login('/login', page.getByLabel('Username', { exact: true }),
    page.getByLabel('Password', { exact: true }), page.getByRole('button', { name: 'Log in', exact: true }));
  else if (site === 'classifieds') await login('/index.php?page=login', page.locator('#email'),
    page.locator('#password'), page.getByRole('button', { name: 'Log in', exact: true }));
  else throw Error('Missing official login for ' + site);
}

const debugPort = 29222;
const browser = () => playwrightBrowser({ preparePage, benchmark: { origins, proxyPort: proxy.address().port,
  visionModel: visionPort ? 'qwen2.5-vl-3b-q4_k_m' : undefined },
  args: ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + debugPort], startupTimeout: 90000,
  recordVideo: recordVideo ? { dir: join(directory, 'video'), size: { width: 1280, height: 800 } } : undefined });
const service = await startServer({ directory: state, port: 0, migrate: false, maxSessions: 2, browser,
  admitNavigation: url => {
    if (!policy.url(url)) throw Error('Destination is outside the benchmark allowlist.');
    return { benchmark: true };
  },
});
let hub;
const tools = new Set(['hopper_see', 'hopper_act', 'hopper_run', 'hopper_extract', 'hopper_screenshot', 'hopper_point', 'hopper_code']);
const running = new Set();
const actions = join(directory, 'actions.jsonl');
const record = event => appendFile(actions, JSON.stringify({ at: Date.now(), ...event }) + '\n');
try {
  const { api } = await connect(service.url, service.tokenPath);
  const opened = await api.see({ url: startUrl, interactive: true });
  if (!opened.ok) throw Error(JSON.stringify(opened.error));
  const sessionId = opened.data.sessionId;
  const documents = new Set([scoredPage.url()]);
  scoredPage.on('framenavigated', frame => {
    if (frame === scoredPage.mainFrame() && policy.url(frame.url())) documents.add(frame.url());
  });
  hub = createSocketServer(socket => {
    const mcp = spawn(process.execPath, [cli, 'mcp', '--no-model'], { env: { ...process.env,
      HOPPER_URL: service.url, HOPPER_HOME: state }, stdio: ['pipe', 'pipe', 'inherit'] });
    running.add(mcp);
    mcp.once('close', () => { running.delete(mcp); socket.end(); });
    socket.on('error', () => mcp.stdin.end());
    mcp.stdin.on('error', () => {});
    const pending = new Map();
    const requests = createInterface({ input: socket });
    requests.on('close', () => mcp.stdin.end());
    requests.on('line', line => {
      const call = JSON.parse(line);
      if (call.method === 'tools/call' && (!tools.has(call.params?.name) ||
          call.params?.arguments?.sessionId !== sessionId || call.params?.arguments?.url !== undefined)) {
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: call.id,
          error: { code: -32602, message: 'Use a benchmark tool with the open session ID.' } }) + '\n');
        return;
      }
      pending.set(call.id, call);
      mcp.stdin.write(line + '\n');
    });
    const responses = createInterface({ input: mcp.stdout });
    void (async () => {
      for await (const line of responses) {
        const reply = JSON.parse(line);
        const call = pending.get(reply.id);
        pending.delete(reply.id);
        if (call?.method === 'tools/list') reply.result.tools = reply.result.tools.filter(tool => tools.has(tool.name));
        if (call?.method === 'tools/call') {
          const { name, arguments: args } = call.params;
          const body = reply.result?.content?.find(part => part.type === 'text')?.text ?? '';
          await record({ name, args, error: Boolean(reply.error || reply.result?.isError),
            response: body.slice(0, 20000), images: reply.result?.content?.filter(part => part.type === 'image').length ?? 0 });
        }
        if (!socket.destroyed) socket.write(JSON.stringify(reply) + '\n');
      }
    })().catch(error => socket.destroy(error));
  });
  await listen(hub, join(sockets, 'mcp.sock'));
  console.log(JSON.stringify({ ready: true, sessionId, url: scoredPage.url(), outboundProbe: probe,
    recordingStart, readyAt: Date.now() }));
  const control = createInterface({ input: process.stdin });
  for await (const line of control) {
    const { answer } = JSON.parse(line);
    const url = scoredPage.url();
    const visited = [...documents].map(address => new URL(address).pathname.replace(/\/key\/[^/]+/g, ''));
    let verdict;
    try {
      if (!policy.url(url)) throw Error('The final page is outside the benchmark allowlist.');
      const { score } = await judge('eval', [join(directory, 'config.json'), 'http://127.0.0.1:' + debugPort, url], answer);
      verdict = { score };
    } catch (error) { verdict = { evaluatorError: error.message }; }
    console.log(JSON.stringify({ ...verdict, url, visited, localVisionCalls, judgedAt: Date.now() }));
    break;
  }
} finally {
  hub?.close();
  for (const mcp of running) mcp.kill('SIGKILL');
  await service.close();
  proxy.close();
  for (const relay of relays) relay.close();
}
