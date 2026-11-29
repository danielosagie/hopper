import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { startServer } from '../../server/index.mjs';
import { playwrightBrowser } from '../../server/browser-adapter.mjs';
import { benchmarkCommitAllowlist } from '../../server/benchmark-navigation.mjs';
import { hopperToolCall } from '../../cli/mcp.mjs';
import { connect } from '../../cli/runtime.mjs';

const [checkout] = process.argv.slice(2);
const html = resolve(checkout, 'miniwob/html');
const origin = 'http://127.0.0.1:8765';
let url;
const policy = benchmarkCommitAllowlist([origin]);
const probe = await fetch('http://192.0.2.1/', { signal: AbortSignal.timeout(1200) })
  .then(() => 'reachable', error => error.cause?.code);
if (probe !== 'ENETUNREACH') throw Error('The benchmark browser requires a loopback-only worker.');

process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/nonexistent-hopper-miniwob-bus';
process.env.DBUS_SYSTEM_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif' };
const proxy = createServer(async (request, response) => {
  const address = policy.url(request.url);
  if (!address || request.headers.host !== address.host || !['GET', 'HEAD'].includes(request.method) ||
      request.headers['sec-fetch-dest'] === 'document' && address.href !== url) {
    response.writeHead(403).end();
    return;
  }
  try {
    const path = resolve(html, '.' + decodeURIComponent(address.pathname));
    if (!path.startsWith(html + sep)) throw Error('Invalid path');
    const bytes = await readFile(path);
    response.writeHead(200, { 'cache-control': 'no-store', 'content-type': types[extname(path)] ?? 'application/octet-stream' });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  } catch { response.writeHead(404).end(); }
});
proxy.on('connect', (request, socket) => socket.destroy());
await new Promise((resolve, reject) => {
  proxy.once('error', reject);
  proxy.listen(0, '127.0.0.1', resolve);
});

let page, service, client, callTool, seed, sessionId, started, terminal;
const chromium = await playwrightBrowser({
  startupTimeout: 240000,
  benchmark: { origins: [origin], proxyPort: proxy.address().port },
  preparePage: async ({ page: current }) => {
    page = current;
    await page.setViewportSize({ width: 500, height: 320 });
  },
});
async function openTrial(directory, task, episodeSeed) {
  if (service) throw Error('Close the prior trial first.');
  url = origin + '/miniwob/' + task + '.html';
  seed = episodeSeed;
  sessionId = started = terminal = page = undefined;
  const targets = new Set();
  const target = method => async options => {
    const lease = await chromium[method](options);
    targets.add(lease);
    return { ...lease, async close() {
      targets.delete(lease);
      await lease.close();
    } };
  };
  service = await startServer({
    directory, port: 0, migrate: false, maxSessions: 1,
    browser: async () => ({
      createTarget: target('createTarget'),
      createNavigationTarget: target('createNavigationTarget'),
      async close() { await Promise.all([...targets].map(lease => lease.close())); },
    }),
    admitNavigation: address => {
      if (!policy.url(address)) throw Error('MiniWoB++ only serves the pinned local task pages.');
      return { benchmark: true };
    },
  });
  client = await connect(service.url, service.tokenPath);
  callTool = hopperToolCall(() => client, () => service.url);
  return { url };
}

async function closeTrial() {
  try { await service?.close(); } finally { service = undefined; }
}
async function metadata() {
  return page.evaluate(() => ({
    done: WOB_DONE_GLOBAL, env_reward: WOB_REWARD_GLOBAL,
    raw_reward: WOB_RAW_REWARD_GLOBAL, reason: WOB_REWARD_REASON,
  }));
}

async function start() {
  const opened = await client.api.see({ url, interactive: true });
  if (!opened.ok) throw Error(JSON.stringify(opened.error));
  const id = opened.data.sessionId;
  try {
    await page.waitForLoadState('load', { timeout: 20000 });
    await page.evaluate(episodeSeed => {
      Math.seedrandom(episodeSeed);
      core.setDataMode('test');
      core.EPISODE_MAX_TIME = 120000;
      core.startEpisodeReal();
    }, seed);
    await page.waitForFunction(() => WOB_TASK_READY, null, { timeout: 10000 });
    started = performance.now();
    sessionId = id;
  } catch (error) {
    await client.api.close(id).catch(() => {});
    throw error;
  }
}

async function invoke({ name, arguments: args }) {
  if (!sessionId) await start();
  if (terminal) return { content: [{ type: 'text', text: 'The task episode ended. Give your final answer.' }] };
  if (args.url && args.url !== url || args.sources) {
    return { isError: true, content: [{ type: 'text', text: 'Use the supplied MiniWoB++ task session.' }] };
  }
  const { url: startUrl, ...input } = args;
  if (input.keepOpen === false) delete input.keepOpen;
  const reply = await callTool({ name, arguments: { ...input, sessionId } });
  const state = await metadata();
  if (state.done) terminal = { ...state, episodeMs: performance.now() - started };
  return reply;
}

async function shutdown() {
  await closeTrial();
  await chromium.close();
  proxy.close();
}
let pending = Promise.resolve();
process.on('message', message => {
  pending = pending.then(async () => {
    try {
      if (message.method === 'close') {
        await shutdown();
        process.removeAllListeners('disconnect');
        process.disconnect?.();
        return;
      }
      const { directory, task, seed } = message.params ?? {};
      const value = message.method === 'open' ? await openTrial(directory, task, seed) :
        message.method === 'finish' ? await closeTrial() :
        message.method === 'call' ? await invoke(message.params) :
        sessionId ? terminal ?? { ...await metadata(), episodeMs: performance.now() - started } : null;
      process.send({ id: message.id, value });
    } catch (error) { process.send({ id: message.id, error: error.message }); }
  });
});
process.on('disconnect', () => {
  void pending.finally(shutdown).catch(() => { process.exitCode = 1; });
});
process.send({ ready: true });
