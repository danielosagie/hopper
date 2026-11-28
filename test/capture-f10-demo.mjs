import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { openDemo, runDemo } from '../cli/demo.mjs';
import { launch } from '../server/browser-adapter.mjs';
import { createClient } from '../sdk/index.mjs';
import { profile } from '../fixtures/f8/demo.mjs';
import { clock, pause } from '../src/timing.mjs';

const output = resolve(process.argv[2] ?? 'research/evidence/f10');
const directory = await mkdtemp(join(tmpdir(), 'fc-f10-demo-capture-'));
await mkdir(output, { recursive: true });
const timer = clock();
const server = await openDemo(directory, 0);
const ready = server.modelReady.then(timer);
let browser;
try {
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  const client = createClient({ baseUrl: server.url, token });
  browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1240, height: 860 },
    recordVideo: { dir: directory, size: { width: 1120, height: 776 } } });
  const page = await context.newPage();
  const outside = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === server.url) return route.continue();
    outside.push(route.request().url());
    return route.abort();
  });
  const video = page.video();
  const capture = file => page.screenshot({ path: join(output, file + '.png'), fullPage: true });
  async function show(hash, text, file) {
    await page.goto(server.url + '/' + hash);
    await page.getByRole('heading', { name: text, exact: true }).waitFor();
    if (file) await capture(file);
  }
  await show('#sites', 'Open the dashboard', 'locked');
  await page.getByLabel('Local bearer token').fill(token);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('heading', { name: 'Health' }).waitFor();
  const rows = [];
  const demo = clock();
  await runDemo(server, async row => {
    assert.equal(row.result.safety.released && Object.keys(row.result.safety.released).length, 0);
    assert.equal(row.result.safety.writesReleased, 0);
    assert.equal(row.result.safety.commitClicks, 0);
    assert.equal(row.result.safety.submits, 0);
    rows.push(row);
    const id = row.result.runId;
    const pageName = ['extract-run', 'navigation-run', 'goal-run', 'replay-run'][rows.length - 1];
    await show('#runs/' + id, 'Run ' + id.slice(0, 8), pageName);
    if (rows.length === 1) await page.getByRole('heading', { name: 'Extracted values' }).waitFor();
    await pause(1300);
  });
  const elapsed = demo();
  await show('#runs', 'Runs', 'runs');
  await pause(900);
  await context.close();
  assert.deepEqual(outside, []);
  await promisify(execFile)('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', await video.path(),
    '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(output, 'demo.mp4')]);

  const stills = await browser.newContext({ viewport: { width: 1240, height: 910 } });
  const still = await stills.newPage();
  await still.addInitScript(value => sessionStorage.setItem('hopper-dashboard-token', value), token);
  async function screenshot(hash, heading, file) {
    await still.goto(server.url + '/' + hash);
    await still.getByRole('heading', { name: heading, exact: true }).waitFor();
    await still.screenshot({ path: join(output, file + '.png'), fullPage: true });
  }
  const destination = rows[1].result.view.url;
  const fill = await client.fill(destination, profile);
  await screenshot('#runs/' + fill.runId, 'Run ' + fill.runId.slice(0, 8), 'fill-run');
  const session = await client.session(destination);
  await session.close();
  await screenshot('#runs/' + session.id, 'Run ' + session.id.slice(0, 8), 'session-run');
  await screenshot('#sites', 'Health', 'sites');
  await screenshot('#sites/jobs.lever.co', 'jobs.lever.co', 'site-detail');
  await screenshot('#site-map', 'Site map', 'site-map');
  const refused = await client.navigate('https://fixture.invalid/unbundled', 'Open the unbundled page.');
  await screenshot('#runs/' + refused.runId, 'Run ' + refused.runId.slice(0, 8), 'failure-run');
  assert.doesNotMatch(await still.locator('main').innerText(), /Error:\s*Error:/i);
  assert.equal(await still.locator('.status').first().evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap');
  await stills.close();
  await writeFile(join(output, 'demo.json'), JSON.stringify({ ready: await ready, elapsed,
    steps: rows, outsideBrowserRequests: outside, warmModel: await client.health() }, null, 2) + '\n');
  console.log(rows.map(row => [row.step, row.timing.ms, row.modelCalls]));
} finally {
  await browser?.close();
  await server.close();
  await rm(directory, { recursive: true, force: true });
}
