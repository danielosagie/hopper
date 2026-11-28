import { hopperEnv } from '../../src/env.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { join } from 'node:path';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { visionSession, screenshotOcr } from '../../src/vision.mjs';
import { opusVision } from '../../src/vision-model.mjs';
import { hostPressure } from '../../src/timing.mjs';

const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const url = 'https://excalidraw.com/';
const log = row => console.log(JSON.stringify(row));
const browser = await visionBrowser({ headed: true, videoDir, record: log, allowCloudScreenshots: true });
const skill = join(out, 'excalidraw.skill.json');
const rect = (x, y, width, height) => ({ region: [x, y, width, height], minChange: 0.002 });
const toolbar = rect(414, 14, 347, 50);
const key = (key, check = toolbar) => ({ op: 'key', key, check });
const drag = (offset, dx, dy, check) => ({ op: 'drag', anchor: 'Rectangle', offset, dx, dy, check });
const click = (offset, check) => ({ op: 'click', anchor: 'Rectangle', offset, check });
const steps = [
  key('r'),
  drag([-256, 212], 224, 128, rect(215, 240, 245, 150)),
  key('r'),
  drag([205, 212], 224, 128, rect(675, 240, 245, 150)),
  key('a'),
  drag([-30, 276], 233, 0, rect(449, 305, 235, 21)),
  key('t'),
  click([-176, 269], rect(298, 289, 92, 40)),
  { op: 'text', text: 'Intake', check: { text: 'Intake' } },
  key('Escape', rect(297, 289, 100, 48)),
  key('t'),
  click([282, 269], rect(753, 289, 95, 40)),
  { op: 'text', text: 'Review', check: { text: 'Review' } },
  key('Escape', rect(753, 289, 95, 48)),
  click([80, 462], rect(753, 289, 95, 48)),
  { op: 'click', anchor: 'Intake', check: { text: 'Double-click or press Enter to edit text' } },
  click([80, 462], rect(297, 289, 105, 48)),
  click([-446, -4], { text: 'Export image' }),
  { op: 'click', anchor: 'Export image...', check: { text: 'Embed scene' } },
];

try {
  for (const id of ['first', 'replay']) {
    const tab = await browser.tab({ downloadOnly: true });
    const v = visionSession(tab, { model: opusVision, settleMs: 450,
      ocr: image => screenshotOcr(image, { mode: '12' }),
      ready: () => tab.page.locator('canvas').first().waitFor({ timeout: 14000 }) });
    const started = Date.now();
    const pressure = await hostPressure();
    try {
      const result = id === 'first' ? await v.learn(url, steps, skill) : await v.replay(skill);
      log({ id, result, ms: Date.now() - started, pressure });
      await writeFile(join(out, 'excalidraw-' + id + '.png'), await v.capture());
      if (!result.pass) continue;
      const complete = tab.page.waitForEvent('download', { timeout: 9000 });
      const saving = v.act({ op: 'click', target: 'Export to PNG', check: { text: 'Embed scene' } });
      const [download, exportAction] = await Promise.all([complete, saving]);
      const output = join(out, id === 'first' ? 'diagram.png' : 'diagram-replay.png');
      await download.saveAs(output);
      const png = await readFile(output);
      const labels = (await screenshotOcr(png, { mode: '12' })).map(row => row.text).join(' ');
      const pass = png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
        png.readUInt32BE(16) >= 680 && /\bIntake\b/.test(labels) && /\bReview\b/.test(labels);
      log({ id, exportAction, output, labels, pass, ms: Date.now() - started });
      await wait(5500);
    } catch (error) { log({ id, error: error.stack, ms: Date.now() - started, pressure }); }
    finally { await tab.close(); log({ id, video: await tab.video.path() }); }
  }
} finally { await browser.close(); log({ audit: browser.counts }); }
