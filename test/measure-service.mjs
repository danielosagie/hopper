import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createClient } from '../sdk/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine } from '../server/engine.mjs';
import { startServer } from '../server/index.mjs';
import { browserPool } from '../server/pool.mjs';
import { clock, load, swapReady, swapUsage, unavailable } from '../src/timing.mjs';
import { offline, resolveOffline } from './support/offline.mjs';

const args = process.argv.slice(2);
const compare = args.includes('--compare-transport');
const output = args.find(arg => !arg.startsWith('--')) ??
  (compare ? 'research/evidence/f6/transport.json' : 'research/evidence/f3/benchmark.json');
const poolSizes = [1, 2, 3, 4, 6, 8, 10, 12];
const median = values => quantile(values, 0.5);

function quantile(values, p) {
  const sorted = values.toSorted((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const fraction = index - Math.floor(index);
  return Math.round((sorted[Math.floor(index)] * (1 - fraction) + sorted[Math.ceil(index)] * fraction) * 100) / 100;
}

function browserPss() {
  if (process.platform !== 'linux') return unavailable;
  const children = pid => readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean);
  function pss(pid) {
    try {
      const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const value = Number(rollup.match(/^Pss:\s+(\d+)/m)?.[1]);
      return children(pid).reduce((total, child) => total + pss(child), value);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return 0;
      throw error;
    }
  }
  try {
    const pids = children(process.pid);
    const total = pids.reduce((size, pid) => size + pss(pid), 0);
    return total > 0 ? total : unavailable;
  } catch { return unavailable; }
}

async function warmMemory(targets) {
  const swap = await swapUsage();
  return { targets, pssKiB: browserPss(), load: load(),
    swapUsedKiB: swap === unavailable ? unavailable : (swap.totalBytes - swap.freeBytes) / 1024 };
}

async function withServer(maxSessions, run) {
  const directory = await mkdtemp(join(tmpdir(), 'fc-measure-'));
  let server;
  try {
    server = await startServer({ directory, port: 0, maxSessions, model: false, resolveEntry: resolveOffline });
    const token = (await readFile(server.tokenPath, 'utf8')).trim();
    return await run(server.service, createClient({ baseUrl: server.url, token }));
  } finally {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const fixtureChecks = ({ proof, needs }, item) => {
  assert.equal(proof.filter(field => field.match).length, item.expected, item.url);
  assert.deepEqual(needs, []);
};

async function trials(fc, size, groups, serviceTiming) {
  const overall = clock();
  const samples = [];
  for (let batch = 0; batch < groups; batch++) {
    await swapReady();
    const start = clock();
    const rows = await Promise.all(Array.from({ length: size }, async (_, index) => {
      const item = offline[(batch * size + index) % offline.length];
      const stop = clock();
      const result = await fc.fill(item.url, item.data);
      const client = stop();
      fixtureChecks(result, item);
      return { fixture: item.entry.fixture, client, timings: result.timings, service: serviceTiming?.get(result.runId) };
    }));
    samples.push({ batch: start(), rows });
  }
  const duration = overall();
  const times = samples.flatMap(sample => sample.rows.map(row => row.client.ms));
  return { size, fills: size * groups, duration, fillsPerMinute: Math.round(size * groups * 60000 / duration.ms),
    medianMs: median(times), p90Ms: quantile(times, 0.9), samples };
}

async function withEngine(capacity, run) {
  let pool;
  try {
    pool = await browserPool(await playwrightBrowser(), capacity);
    const engine = createEngine({ pool, resolveEntry: resolveOffline });
    const fc = {
      async fill(url, data) {
        const session = await engine.open(url);
        try {
          const result = await engine.fill(session, data, { onStep() {} });
          const safety = await engine.audit(session);
          assert.equal(safety.submits, 0);
          assert.equal(safety.verified, true);
          return result;
        } finally {
          await engine.close(session);
        }
      },
    };
    return await run(fc);
  } finally {
    await pool?.close();
  }
}

async function warm(fc) {
  for (const item of offline) fixtureChecks(await fc.fill(item.url, item.data), item);
}

function summarizeWindows(windows) {
  const rows = windows.flatMap(window => window.samples.flatMap(sample => sample.rows));
  const times = rows.map(row => row.client.ms);
  const durationMs = windows.reduce((sum, window) => sum + window.duration.ms, 0);
  const outside = rows.filter(row => row.service).map(row => row.client.ms - row.service.ms);
  return { fills: rows.length, medianMs: median(times), p90Ms: quantile(times, 0.9),
    fillsPerMinute: Math.round(rows.length * 60000 / durationMs),
    medianTransportMs: outside.length ? median(outside) : undefined, windows };
}

async function pureEngine(capacity = 1) {
  return withEngine(capacity, async fc => {
    await warm(fc);
    return summarizeWindows([await trials(fc, capacity, 12 / capacity)]);
  });
}

async function compareTransport(capacity) {
  return withServer(capacity, (service, traced) => withEngine(capacity, async bare => {
    await warm(bare);
    await warm(traced);
    await service.flushImages();
    const timings = new Map();
    const original = service.fill;
    service.fill = async (...args) => {
      const stop = clock();
      const result = await original(...args);
      timings.set(result.runId, stop());
      return result;
    };
    const windows = [];
    for (const order of [['bare', 'traced'], ['traced', 'bare']]) {
      const pair = { order };
      for (const kind of order) {
        pair[kind] = await trials(kind === 'bare' ? bare : traced, capacity, 12 / capacity,
          kind === 'traced' ? timings : undefined);
        if (kind === 'traced') await service.flushImages();
      }
      windows.push(pair);
    }
    return { order: windows.map(pair => pair.order),
      bare: summarizeWindows(windows.map(pair => pair.bare)), traced: summarizeWindows(windows.map(pair => pair.traced)) };
  }));
}

await mkdir(dirname(output), { recursive: true });
if (compare) {
  const metadata = { at: new Date().toISOString(), node: process.version, load: load() };
  const sequential = await compareTransport(1);
  const concurrent = await compareTransport(3);
  const overheadPercent = ({ traced, bare }) => +(100 * (traced.medianMs / bare.medianMs - 1)).toFixed(2);
  const overhead = { sequential: overheadPercent(sequential), concurrent: overheadPercent(concurrent) };
  await writeFile(output, JSON.stringify({ metadata, sequential, concurrent, overhead }, null, 2) + '\n');
  console.log(JSON.stringify({ bareSequentialMs: sequential.bare.medianMs, httpSequentialMs: sequential.traced.medianMs,
    bareConcurrentMs: concurrent.bare.medianMs, httpConcurrentMs: concurrent.traced.medianMs, overhead }));
  process.exit(0);
}

const metadata = { at: new Date().toISOString(), node: process.version, load: load() };
const concurrency = [];
for (const size of poolSizes) {
  await swapReady();
  const row = await withServer(size, async (_, fc) => {
    for (const item of offline) fixtureChecks(await fc.fill(item.url, item.data), item);
    return trials(fc, size, Math.max(3, Math.ceil(12 / size / offline.length) * offline.length));
  });
  concurrency.push(row);
  console.log(JSON.stringify({ size, fills: row.fills, medianMs: row.medianMs, p90Ms: row.p90Ms,
    fillsPerMinute: row.fillsPerMinute, load: row.duration.start }));
  if (row.medianMs >= concurrency[0].medianMs * 2) break;
}
const doubled = concurrency.find(row => row.medianMs >= concurrency[0].medianMs * 2);
const limit = concurrency.at(doubled ? -2 : -1).size;
const throughput = await withServer(limit, async (_, fc) => {
  for (const item of offline) fixtureChecks(await fc.fill(item.url, item.data), item);
  return trials(fc, limit, Math.max(4, Math.ceil(32 / limit)));
});
const overhead = await withServer(1, async (service, fc) => {
  for (const item of offline) fixtureChecks(await fc.fill(item.url, item.data), item);
  const pairs = [];
  for (const [index, item] of [...offline, ...offline, ...offline].entries()) {
    const pair = { fixture: item.entry.fixture };
    const call = {
      direct: () => service.fill(item.url, item.data, 'dry'),
      http: () => fc.fill(item.url, item.data),
    };
    for (const path of index % 2 ? ['http', 'direct'] : ['direct', 'http']) {
      const start = clock();
      const result = await call[path]();
      pair[path] = { wall: start(), timings: result.timings };
      fixtureChecks(result, item);
    }
    pairs.push(pair);
  }
  return {
    medianDirectMs: median(pairs.map(pair => pair.direct.wall.ms)),
    medianHttpMs: median(pairs.map(pair => pair.http.wall.ms)),
    medianPairedWallDeltaMs: median(pairs.map(pair => pair.http.wall.ms - pair.direct.wall.ms)),
    medianHttpOutsideServiceMs: median(pairs.map(pair => pair.http.wall.ms - pair.http.timings.total.ms)),
    pairs,
  };
});
const engine = await pureEngine();
let browser;
const memory = [];
try {
  browser = await playwrightBrowser();
  await new Promise(resolve => setTimeout(resolve, 500));
  memory.push(await warmMemory(0));
  for (let index = 1; index <= limit; index++) {
    await swapReady();
    await browser.createTarget();
    await new Promise(resolve => setTimeout(resolve, 180));
    memory.push(await warmMemory(index));
  }
} finally { await browser?.close(); }
const firstPss = memory[0].pssKiB;
const lastPss = memory.at(-1).pssKiB;
const warmContextMiB = firstPss === unavailable || lastPss === unavailable
  ? unavailable : +((lastPss - firstPss) / limit / 1024).toFixed(2);
const report = { metadata, concurrency, firstDouble: doubled?.size ?? null, limit, throughput, overhead, engine, memory, warmContextMiB };
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ limit, throughput: throughput.fillsPerMinute, directMs: overhead.medianDirectMs,
  httpMs: overhead.medianHttpMs, httpOutsideMs: overhead.medianHttpOutsideServiceMs,
  pureEngineMs: engine.medianMs, warmContextMiB }));
