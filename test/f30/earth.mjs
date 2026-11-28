import { hopperEnv } from '../../src/env.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { mapUrl, placeUrl } from '../../src/vision-maps.mjs';
import { hostPressure } from '../../src/timing.mjs';

const base = 'https://earth.google.com/web/';
const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const log = row => console.log(JSON.stringify(row));
const browser = await visionBrowser({ headed: true, videoDir, record: log });
const cases = [
  ['atlanta', placeUrl(base, 'Atlanta, GA')],
  ['chicago', mapUrl(base, { lat: 41.8781, lon: -87.6298, zoom: 12 })],
];
try {
  for (const [id, url] of cases) {
    const tab = await browser.tab();
    const started = Date.now();
    const pressure = await hostPressure();
    try {
      const landed = await tab.open(url);
      log({ id, url, landed, ms: Date.now() - started, pressure });
    } catch (error) {
      log({ id, url, error: error.message, ms: Date.now() - started, pressure });
    } finally {
      await wait(4400);
      try {
        const { data } = await tab.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await writeFile(join(out, 'earth-' + id + '.png'), Buffer.from(data, 'base64'));
      } catch (error) { log({ id, screenshotError: error.message }); }
      await tab.close();
      log({ id, video: await tab.video.path() });
    }
  }
} finally { await browser.close(); log({ audit: browser.counts }); }
