import { hopperEnv } from '../../src/env.mjs';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { visionSession } from '../../src/vision.mjs';
import { hostPressure } from '../../src/timing.mjs';

const exec = promisify(execFile);
const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const log = row => console.log(JSON.stringify(row));
const browser = await visionBrowser({ headed: true, videoDir, record: log });
const url = 'https://www.photopea.com/';
const skill = join(out, 'photopea.skill.json');
const steps = [
  { op: 'click', anchor: 'Image', check: { text: 'Adjustments' } },
  { op: 'click', anchor: 'Image', offset: [50, 68], check: { text: 'Invert' } },
  { op: 'click', anchor: 'Image', offset: [231, 424], check: { region: [245, 340, 275, 160], minChange: 0.95 } },
];

async function colors(path) {
  const { stdout } = await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', path, '-vf', 'format=rgb24,crop=2:1:373:415:exact=1', '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-threads', '1', '-'], { encoding: 'buffer', maxBuffer: 1024, timeout: 7000 });
  return [...stdout];
}

try {
  for (const id of ['first', 'replay']) {
    const tab = await browser.tab({ downloadOnly: true });
    const started = Date.now();
    const pressure = await hostPressure();
    const before = join(out, 'photopea-' + id + '-before.png');
    const after = join(out, 'photopea-' + id + '-invert.png');
    const v = visionSession(tab, { settleMs: 650, ready: async () => {
      const center = async locator => {
        await locator.waitFor({ timeout: 12000 });
        const b = await locator.boundingBox();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const start = tab.page.getByText('Start using Photopea', { exact: true }).first();
      const at = await center(start);
      await tab.checkPoint(at.x, at.y);
      await start.click({ timeout: 12000 });
      const picker = tab.page.getByText(/Open From Computer/).filter({ visible: true }).first();
      const button = await center(picker);
      await tab.checkPoint(button.x, button.y);
      const [chooser] = await Promise.all([
        tab.page.waitForEvent('filechooser', { timeout: 14000 }),
        picker.click({ timeout: 12000 }),
      ]);
      await chooser.setFiles(join(out, 'photopea-source.png'));
      await tab.page.getByText('photopea-source.png', { exact: true }).first().waitFor({ timeout: 15000 });
      await wait(400);
      await tab.page.screenshot({ path: before });
    } });
    try {
      const result = id === 'first' ? await v.learn(url, steps, skill) : await v.replay(skill);
      await writeFile(after, await v.capture());
      const pre = await colors(before);
      const post = await colors(after);
      const pass = result.pass && pre.length === 6 && post.length === 6 &&
        pre.every((value, index) => Math.abs(value + post[index] - 255) <= 5);
      log({ id, result, pass, pre, post, ms: Date.now() - started, pressure });
      await wait(5500);
    } catch (error) { log({ id, error: error.stack, ms: Date.now() - started, pressure }); }
    finally { await tab.close(); log({ id, video: await tab.video.path() }); }
  }
} finally { await browser.close(); log({ audit: browser.counts }); }
