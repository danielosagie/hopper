import { hopperEnv } from '../../src/env.mjs';
import { chromium } from 'playwright';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from '../../server/index.mjs';
import { saveLeads } from '../../src/lead-evidence.mjs';
import { hostPressure } from '../../src/timing.mjs';

const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const reviewed = JSON.parse(await readFile(join(out, 'leads.json'), 'utf8'));
const directory = await mkdtemp(join(tmpdir(), 'fc-leads-replay-'));
const path = join(directory, 'leads.json');
let browser, server;
try {
  await saveLeads(path, { ...reviewed, status: 'Replaying saved public proof.', rows: [] });
  server = await startServer({ directory, port: 0, model: false, cloudVerification: false });
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  browser = await chromium.launch({ headless: false, env: { ...process.env, DISPLAY: ':0' }, args: ['--ozone-platform=x11'] });
  const viewport = { width: 1200, height: 780 };
  const context = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } });
  const page = await context.newPage();
  await page.addInitScript(value => sessionStorage.setItem('hopper-dashboard-token', value), token);
  const started = Date.now();
  const pressure = await hostPressure();
  await page.goto(server.url + '/#leads');
  await page.getByText('No businesses recorded.').waitFor();
  for (let index = 1; index <= reviewed.rows.length; index++) {
    await saveLeads(path, { ...reviewed, status: 'Replay from saved public proof. ' + index + ' businesses.',
      rows: reviewed.rows.slice(0, index) });
    await wait(1050);
  }
  await saveLeads(path, reviewed);
  await page.getByText(reviewed.status).waitFor();
  const proof = page.locator('tbody tr').first().locator('td').nth(1).locator('details');
  await proof.evaluate(el => { el.open = true; });
  const rows = await page.locator('tbody tr').count();
  await page.screenshot({ path: join(out, 'leads-dashboard-reviewed.png') });
  await wait(5100);
  await context.close();
  console.log(JSON.stringify({ pass: rows === reviewed.rows.length, rows, publicLoads: 0, modelCalls: 0,
    pressure, ms: Date.now() - started, video: await page.video().path() }));
} finally {
  await browser?.close();
  await server?.close();
  await rm(directory, { recursive: true, force: true });
}
