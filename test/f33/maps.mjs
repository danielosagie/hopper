import { hopperEnv } from '../../src/env.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { robotsAdmission } from '../../src/robots.mjs';
import { hostPressure } from '../../src/timing.mjs';

const out = 'research/evidence/f33';
const videoDir = hopperEnv('HOPPER_F33_VIDEO') ?? '/tmp/fc-f33-video';
const query = 'https://www.google.com/maps?q=specialty+coffee+roasters+Atlanta';
const log = row => console.log(JSON.stringify(row));
const admit = robotsAdmission({ record: ({ url, status }) => log({ robots: url, status }) });
const browser = await visionBrowser({ headed: true, paceMs: 1100, videoDir, admit, record: log });
const tab = await browser.tab();
const page = tab.page;
const links = page.locator('[role=feed] a[href*="/maps/place/"][aria-label]');
const candidates = new Map();
const cards = [];
const started = Date.now();
const minutes = 165_000;
async function snap(name) {
  const { data } = await tab.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(out + '/' + name + '.png', Buffer.from(data, 'base64'));
}
async function readResults() {
  const rows = await links.evaluateAll(nodes => nodes.map(node => ({
    name: node.getAttribute('aria-label'), url: node.href,
    listing: node.closest('[role=article], .Nv2PK')?.innerText.trim() ?? node.innerText.trim(),
  })));
  for (const row of rows) if (!candidates.has(row.name)) candidates.set(row.name, row);
}
try {
  await mkdir(out + '/maps-cards', { recursive: true });
  log({ pressure: await hostPressure() });
  await tab.open(query);
  await links.first().waitFor({ timeout: 30000 });
  await snap('maps-results');
  for (let i = 0; i < 6 && candidates.size < 25; i++) {
    const before = candidates.size;
    await readResults();
    await tab.act(async () => {
      await tab.checkPoint(300, 480);
      await page.mouse.move(300, 480);
      await page.mouse.wheel(0, 580);
    });
    await wait(1400);
    if (i === 2) await snap('maps-panel-scroll');
    if (i >= 3 && candidates.size === before) break;
  }
  await readResults();
  log({ candidates: candidates.size, elapsed: Date.now() - started });
  await writeFile(out + '/maps-results.json', JSON.stringify([...candidates.values()], null, 2) + '\n');
  for (const candidate of [...candidates.values()].slice(0, 25)) {
    if (Date.now() - started > minutes) break;
    try {
      await admit(candidate.url);
      const result = links.and(page.getByRole('link', { name: candidate.name, exact: true })).first();
      await tab.act(async () => {
        await tab.healthy();
        await result.scrollIntoViewIfNeeded({ timeout: 4000 });
        const box = await result.boundingBox();
        const x = Math.round(box.x + box.width / 2);
        const y = Math.round(Math.max(90, Math.min(717, box.y + box.height / 2)));
        await tab.checkPoint(x, y);
        await page.mouse.move(x, y);
        await page.mouse.click(x, y);
      });
      const heading = page.getByRole('heading', { name: candidate.name, exact: true }).first();
      await heading.waitFor({ timeout: 6500 });
      const details = page.locator('[data-item-id="address"], [data-item-id="authority"], [data-item-id^="phone:tel:"]');
      await details.first().waitFor({ timeout: 3000 }).catch(() => {});
      const card = await page.evaluate(() => {
        const fields = [...document.querySelectorAll('[data-item-id]')].map(el => ({
          key: el.getAttribute('data-item-id'), label: el.getAttribute('aria-label'),
          display: el.innerText.trim().replace(/^[\uE000-\uF8FF]\s*/, ''), url: el.href,
        })).filter(row => /^(?:address|authority|phone:tel:)/.test(row.key) && (row.display || row.label));
        const name = document.querySelector('h1.DUwDvf, main h1')?.innerText;
        const panel = document.querySelector('[role=main]:not(body)');
        return { url: location.href, name, fields, ratings: [...(panel ?? document).querySelectorAll('[role=img][aria-label*="star"]')]
          .map(el => el.getAttribute('aria-label')).slice(0, 5) };
      });
      await tab.healthy();
      cards.push({ ...candidate, card });
      await snap('maps-cards/' + String(cards.length).padStart(2, '0'));
      await wait(600);
      log({ card: candidate.name, fields: card.fields.length, elapsed: Date.now() - started });
    } catch (error) {
      log({ card: candidate.name, error: error.message.split('\n')[0] });
      if (/gate|verification/i.test(error.message)) break;
    } finally {
      await writeFile(out + '/maps-cards.json', JSON.stringify(cards, null, 2) + '\n');
    }
  }
} finally {
  await tab.close();
  log({ video: await tab.video.path(), audit: browser.counts, ms: Date.now() - started });
  await browser.close();
}
