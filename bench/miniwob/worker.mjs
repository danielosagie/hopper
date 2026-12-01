import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { startServer } from '../../server/index.mjs';
import { playwrightBrowser } from '../../server/browser-adapter.mjs';
import { benchmarkCommitAllowlist } from '../../server/benchmark-navigation.mjs';
import { hopperToolCall } from '../../cli/mcp.mjs';
import { connect } from '../../cli/runtime.mjs';
import { fixture, fixtureHtml } from '../teacher/fixtures.mjs';
import { visibleState } from '../reliability/dom-state.mjs';
import { geometryScene } from '../reliability/geometry-page.mjs';

const [checkout, mode] = process.argv.slice(2);
const synthetic = mode === '--teacher-fixtures';
const html = resolve(checkout, 'miniwob/html');
const origin = synthetic ? 'http://127.0.0.1:8766' : 'http://127.0.0.1:8765';
let url, config;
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
    if (synthetic) {
      if (address.href !== url) return response.writeHead(404).end();
      response.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' });
      response.end(request.method === 'HEAD' ? undefined : fixtureHtml(config));
      return;
    }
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

let page, service, callTool, sessionId, deadline, episodeTarget;
const chromium = await playwrightBrowser({
  startupTimeout: 240000,
  benchmark: { origins: [origin], proxyPort: proxy.address().port },
  preparePage: async ({ page: current }) => {
    page = current;
    await page.setViewportSize(synthetic ? { width: 840, height: 650 } : { width: 500, height: 320 });
  },
});
async function openTrial(directory, task, seed, expiresAt) {
  if (service) throw Error('Close the prior trial first.');
  config = synthetic ? fixture(task, seed) : undefined;
  url = origin + (synthetic ? '/hopper-teacher/' : '/miniwob/') + task + '.html';
  deadline = expiresAt;
  sessionId = page = undefined;
  episodeTarget = undefined;
  const targets = new Set();
  const target = method => async options => {
    const lease = await chromium[method](options);
    targets.add(lease);
    episodeTarget = lease;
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
      if (!policy.url(address)) throw Error('The worker only serves its local benchmark pages.');
      return { benchmark: true };
    },
  });
  const client = await connect(service.url, service.tokenPath);
  callTool = hopperToolCall(() => client, () => service.url);
  const opened = await client.api.see({ url, interactive: true });
  if (!opened.ok) throw Error(JSON.stringify(opened.error));
  sessionId = opened.data.sessionId;
  await page.waitForLoadState('load', { timeout: 20000 });
  if (synthetic) await page.waitForFunction(() => window.hopperFixtureReadBack, null, { timeout: 10000 });
  else {
    await page.evaluate(({ seed, deadline }) => {
      Math.seedrandom(seed);
      core.setDataMode('test');
      core.EPISODE_MAX_TIME = Math.max(1, deadline - Date.now());
      const endEpisode = core.endEpisode;
      core.endEpisode = function (...args) {
        const endedAt = Date.now();
        if (core.EP_TIMER !== null) window.__hopperEpisodeEndedAt = endedAt;
        return endEpisode.apply(this, endedAt >= deadline ? [-1, false, 'timed out'] : args);
      };
      core.startEpisodeReal();
    }, { seed, deadline });
    await page.waitForFunction(() => WOB_TASK_READY, null, { timeout: 10000 });
  }
  const instruction = config?.instruction ?? await page.evaluate(() => core.getUtterance());
  const view = await callTool({ name: 'hopper_see', arguments: { sessionId } });
  if (view.isError) throw Error('Could not read the initial MiniWoB++ view.');
  if (Date.now() >= deadline) throw Error('MiniWoB++ setup exceeded the episode time limit.');
  return { instruction, view };
}

async function closeTrial() {
  try { await service?.close(); } finally { service = undefined; }
}

async function geometryAction(action) {
  if (!service || Date.now() >= deadline || (await metadata()).done) throw Error('No active MiniWoB++ episode.');
  if (action.op === 'click' || action.op === 'drag') {
    const result = await invoke({ name: 'hopper_act', arguments: action });
    if (result.isError) throw Error(result.content[0]?.text ?? 'Geometry action failed.');
    return JSON.parse(result.content[0].text);
  }
  if (action.op !== 'pointerPath' || !Array.isArray(action.points) || action.points.length < 2 || action.points.length > 65) {
    throw Error('Provide a bounded pointer path.');
  }
  const size = page.viewportSize();
  for (const { x, y } of action.points) {
    if (![x, y].every(Number.isFinite) || x < 0 || x >= size.width || y < 0 || y >= size.height) {
      throw Error('Pointer path leaves the viewport.');
    }
  }
  const allowed = await page.evaluate(points => points.every(({ x, y }) =>
    document.elementFromPoint(x, y)?.closest('svg,canvas')), action.points);
  if (!allowed) throw Error('Pointer path must stay on a drawing surface.');
  const [start, ...points] = action.points;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    for (const { x, y } of points) await page.mouse.move(x, y);
  } finally {
    await page.mouse.up();
  }
  return { guard: { writesReleased: (await episodeTarget.audit()).writesReleased } };
}

async function metadata() {
  return page.evaluate(() => ({
    done: WOB_DONE_GLOBAL, env_reward: WOB_REWARD_GLOBAL,
    raw_reward: WOB_RAW_REWARD_GLOBAL, reason: WOB_REWARD_REASON, endedAt: window.__hopperEpisodeEndedAt,
  }));
}

async function invoke({ name, arguments: args }) {
  if (!service || !sessionId) throw Error('Call bench_next to start an episode.');
  if (Date.now() >= deadline || !synthetic && (await metadata()).done) {
    return { content: [{ type: 'text', text: 'The task page stopped. Call bench_submit to record the result.' }] };
  }
  if (args.url && args.url !== url || args.sources) {
    return { isError: true, content: [{ type: 'text', text: 'Use the supplied MiniWoB++ task session.' }] };
  }
  const { url: startUrl, ...input } = args;
  if (input.keepOpen === false) delete input.keepOpen;
  return callTool({ name, arguments: { ...input, sessionId } });
}

async function finishTrial(cutoff, timedOut) {
  try {
    if (synthetic) {
      const { savedAt, saved } = await page.evaluate(() => window.hopperFixtureReadBack());
      return { saved: savedAt <= cutoff ? saved : null, savedAt };
    }
    const state = await metadata();
    const { writesReleased } = await episodeTarget.audit();
    const { endedAt, ...reward } = state;
    if (endedAt <= cutoff) return { ...reward, writesReleased };
    if (timedOut) {
      const timed = await page.evaluate(() => {
        // Use the same terminal event as Farama's timer if the browser has not run it yet.
        if (!WOB_DONE_GLOBAL) core.endEpisode(-1, false, 'timed out');
        if (WOB_REWARD_REASON === 'timed out') {
          return { done: WOB_DONE_GLOBAL, env_reward: WOB_REWARD_GLOBAL,
            raw_reward: WOB_RAW_REWARD_GLOBAL, reason: WOB_REWARD_REASON };
        }
        return { done: false, raw_reward: 0, env_reward: 0, reason: null };
      });
      return { ...timed, writesReleased };
    }
    return { done: false, raw_reward: 0, env_reward: 0, reason: null, writesReleased };
  } finally { await closeTrial(); }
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
      const { directory, task, seed, deadline, cutoff, timedOut } = message.params ?? {};
      let value;
      switch (message.method) {
        case 'next': value = await openTrial(directory, task, seed, deadline); break;
        case 'submit': value = await finishTrial(cutoff, timedOut); break;
        case 'call': value = await invoke(message.params); break;
        case 'readback': value = await page.evaluate(visibleState, { root: '#area' }); break;
        case 'guard': value = await episodeTarget.audit(); break;
        case 'geometry': value = await page.evaluate(geometryScene); break;
        case 'geometryAction': value = await geometryAction(message.params); break;
        case 'discard': await closeTrial(); break;
        default: throw Error('Unknown MiniWoB++ worker method.');
      }
      process.send({ id: message.id, value });
    } catch (error) { process.send({ id: message.id, error: error.message }); }
  });
});
process.on('disconnect', () => {
  void pending.finally(shutdown).catch(() => { process.exitCode = 1; });
});
process.send({ ready: true });
