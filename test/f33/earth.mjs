import { hopperEnv } from '../../src/env.mjs';
import { rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { observeMap, placeUrl } from '../../src/vision-maps.mjs';
import { screenshotOcr } from '../../src/vision.mjs';
import { hostPressure } from '../../src/timing.mjs';

const out = 'research/evidence/f33';
const log = row => console.log(JSON.stringify(row));
const exec = promisify(execFile);
const browser = await visionBrowser({ headed: true, paceMs: 1110, launchTimeout: 90000,
  videoDir: hopperEnv('HOPPER_F33_VIDEO') ?? '/tmp/fc-f33-video',
  record: row => log(row.policy ? { robots: row.policy.url, status: row.policy.status } : row) });
const tab = await browser.tab();
const page = tab.page;
const started = Date.now();
const bounded = () => { if (Date.now() - started >= 165000) throw Error('Live session reached its time limit'); };
const ocr = image => screenshotOcr(image).catch(() => []);
const cities = [
  { id: 'atlanta', name: 'Atlanta, GA', center: [33.75, -84.39], query: 'coffee roasters Atlanta', count: 3,
    places: ['Black Coffee Atlanta', 'Harbor Coffee Atlanta', 'Green Beans ATL'] },
  { id: 'chicago', name: 'Chicago, IL', center: [41.88, -87.63], query: 'coffee roasters Chicago', count: 2,
    places: ['Gaslight Coffee Roasters, Chicago', 'Dark Matter Coffee The Mothership, Chicago'] },
];
async function shot(name) {
  bounded();
  const { data } = await tab.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const image = Buffer.from(data, 'base64');
  if (name) await writeFile(out + '/earth-' + name + '.png', image);
  return image;
}
async function click(x, y) {
  bounded();
  await tab.act(async () => {
    try { await tab.checkPoint(x, y); }
    catch (error) { throw Error(error.message + ' at ' + Math.round(x) + ', ' + Math.round(y)); }
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
  });
}
async function dismissTips() {
  for (let index = 0; index < 5; index++) {
    const rows = await ocr(await shot());
    if (rows.some(row => /New from Google Earth/i.test(row.text))) {
      await click(804, 150);
      await wait(550);
      continue;
    }
    const tip = rows.find(row => /\bDismiss\b/i.test(row.text));
    if (!tip) return;
    await click(tip.box[0] + tip.box[2] / 2, tip.box[1] + tip.box[3] / 2);
    await wait(550);
  }
}
async function closeAnnouncement() {
  const { data } = await tab.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false,
    clip: { x: 368, y: 130, width: 205, height: 40, scale: 2 } });
  const rows = await screenshotOcr(Buffer.from(data, 'base64'), { mode: '7' }).catch(() => []);
  if (rows.some(row => /New from Google Earth/i.test(row.text))) {
    await click(804, 150);
    await wait(750);
  }
}
async function search(query, first = false) {
  try {
    if (!hopperEnv('HOPPER_F33_EARTH_DIRECT')) {
      await dismissTips();
      await click(179, 57);
      if (!first) await click(407, 57);
      await tab.act(async () => {
        await tab.healthy();
        await page.keyboard.insertText(query);
      });
      await tab.act(async () => {
        await tab.healthy();
        await page.keyboard.press('Enter');
      });
    }
  } catch (error) {
    if (!/Protected control/.test(error.message)) throw error;
  }
  const slug = () => decodeURIComponent(new URL(page.url()).pathname.split('/')[3] ?? '').replaceAll('+', ' ');
  let until = Date.now() + (hopperEnv('HOPPER_F33_EARTH_DIRECT') ? 0 : 4200);
  while (Date.now() < until && slug() !== query) {
    await tab.healthy();
    await wait(550);
  }
  if (slug() !== query) {
    bounded();
    log({ query, via: 'document', previous: page.url() });
    await tab.open(placeUrl('https://earth.google.com/web/', query));
    until = Date.now() + 23000;
    while (Date.now() < until && (!observeMap(page.url()) || slug() !== query)) {
      await tab.healthy();
      await wait(750);
    }
    if (slug() !== query) throw Error('Earth search did not open ' + query);
  }
  return page.url();
}
async function flyTo(city, center, first) {
  await search(city, first);
  const until = Date.now() + 12000;
  let state;
  while (Date.now() < until) {
    state = observeMap(page.url());
    if (state && Math.hypot(state.lat - center[0], state.lon - center[1]) < 0.45 && state.zoom >= 8) break;
    await wait(700);
  }
  if (!state || Math.hypot(state.lat - center[0], state.lon - center[1]) >= 0.45) throw Error('Earth did not fly to ' + city);
  log({ skill: 'flyTo', city, state, url: page.url(), ms: Date.now() - started, modelCalls: 0 });
}
async function cropText(path) {
  const cropped = path.replace('.png', '-crop.tmp.png');
  try {
    await exec('ffmpeg', ['-loglevel', 'error', '-threads', '1', '-i', path,
      '-vf', 'crop=355:595:828:100,scale=710:1190', '-frames:v', '1', '-threads', '1', '-y', cropped], { timeout: 8000 });
    return (await exec('tesseract', [cropped, 'stdout', '--psm', '11'], { timeout: 18000 })).stdout;
  } finally { await rm(cropped, { force: true }); }
}
function cardProof(lines) {
  if (!lines.some(line => /Save to project/.test(line))) return { verified: false };
  const first = lines.findIndex(line => /(?:^|,\s*)\d{2,5}(?:\s+[A-Za-z]|$)/.test(line));
  if (first < 0) return { verified: false };
  const parts = lines.slice(first, first + 4).filter(line => /[A-Za-z]{2}/.test(line));
  const end = parts.findIndex(line => /\b\d{5}\b/.test(line));
  if (end < 0) return { verified: false };
  const line = parts.slice(0, end + 1).join(' ');
  const named = /^(.+?),\s+(\d+\s.+)$/.exec(line);
  const name = (named?.[1] ?? lines[0]).replace(/^[^\p{L}\p{N}]+/u, '');
  const address = named?.[2] ?? line;
  return { name, address, verified: true };
}
async function readCard(city, index) {
  await click(151, 170 + index * 74);
  await wait(3400);
  await tab.healthy();
  const name = city + '-card-' + (index + 1);
  await shot(name);
  const text = await cropText(out + '/earth-' + name + '.png');
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  const proof = cardProof(lines);
  log({ skill: 'readCard', city, index, ...proof, ocr: lines, url: page.url(), ms: Date.now() - started, modelCalls: 0 });
  if (!proof.verified) return;
  await click(1160, 122);
  await wait(700);
  const visible = await ocr(await shot());
  if (!visible.some(row => row.box[0] < 300 && /^Places$/i.test(row.text))) {
    await click(12, 432);
    await wait(650);
  }
}

async function openNamedCard(city, query, index) {
  bounded();
  await tab.open(placeUrl('https://earth.google.com/web/', query));
  const file = city + '-named-' + (index + 1);
  const until = Date.now() + 26000;
  let lines = [];
  let proof = { verified: false };
  while (Date.now() < until) {
    await wait(2800);
    await tab.healthy();
    await closeAnnouncement();
    await shot(file);
    const text = await cropText(out + '/earth-' + file + '.png').catch(() => '');
    lines = text.split('\n').map(line => line.trim()).filter(Boolean);
    proof = cardProof(lines);
    if (proof.verified) break;
  }
  log({ skill: 'readCard', city, query, ...proof,
    ocr: lines, url: page.url(), ms: Date.now() - started, modelCalls: 0 });
}

try {
  log({ pressure: await hostPressure() });
  const only = cities.find(city => city.id === process.argv[2]);
  const start = only ? placeUrl('https://earth.google.com/web/', only.query) : 'https://earth.google.com/web/';
  await tab.open(start);
  const until = Date.now() + 22000;
  while (Date.now() < until && !observeMap(page.url())) { await tab.healthy(); await wait(1000); }
  await wait(2200);
  await dismissTips();
  if (!only) await shot('start-f33');
  for (const city of only ? [only] : cities) {
    if (only) {
      const until = Date.now() + 30000;
      let state;
      while (Date.now() < until) {
        await tab.healthy();
        state = observeMap(page.url());
        if (state && Math.hypot(state.lat - city.center[0], state.lon - city.center[1]) < 0.45 && state.zoom >= 8) break;
        await wait(700);
      }
      if (!state || Math.hypot(state.lat - city.center[0], state.lon - city.center[1]) >= 0.45) throw Error('Earth did not reach ' + city.name);
      log({ skill: 'flyTo', city: city.name, state, url: page.url(), ms: Date.now() - started, modelCalls: 0 });
      await dismissTips();
      await shot(city.id + '-results');
      log({ skill: 'search', city: city.id, query: city.query, url: page.url(), ms: Date.now() - started, modelCalls: 0 });
      if (process.argv[3] === 'named') {
        for (const [index, query] of city.places.entries()) await openNamedCard(city.id, query, index);
      } else {
        for (let index = 0; index < city.count; index++) await readCard(city.id, index);
      }
      continue;
    }
    await flyTo(city.name, city.center, !observeMap(page.url()) || !new URL(page.url()).pathname.includes('/search/'));
    await shot(city.id + '-arrived');
    await dismissTips();
    await tab.act(async () => {
      await tab.checkPoint(680, 425);
      await page.mouse.move(680, 425);
      await page.mouse.wheel(0, -650);
    });
    await wait(3200);
    await shot(city.id + '-zoomed');
    const url = await search(city.query);
    await wait(2500);
    await dismissTips();
    await shot(city.id + '-results');
    log({ skill: 'search', city: city.id, query: city.query, url, ms: Date.now() - started, modelCalls: 0 });
    for (let index = 0; index < city.count; index++) await readCard(city.id, index);
  }
} catch (error) {
  log({ error: error.message.split('\n')[0], ms: Date.now() - started });
  await shot('stop').catch(() => {});
} finally {
  await tab.close();
  log({ video: await tab.video.path(), audit: browser.counts, ms: Date.now() - started });
  await browser.close();
}
