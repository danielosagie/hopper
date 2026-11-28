import { hopperEnv } from '../../src/env.mjs';
import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from '../../server/index.mjs';
import { leadCsv, leadFields, saveLeads } from '../../src/lead-evidence.mjs';
import { robotsAdmission } from '../../src/robots.mjs';
import { hostPressure, swapReady } from '../../src/timing.mjs';
import { visionBrowser } from '../../src/vision-browser.mjs';

const out = 'research/evidence/f33';
const videoDir = hopperEnv('HOPPER_F33_VIDEO') ?? '/tmp/fc-f33-video';
const log = row => console.log(JSON.stringify(row));
const all = JSON.parse(await readFile(out + '/maps-cards.json', 'utf8'));
const cards = all.filter(row => row.name === row.card.name);
const endpoint = 'https://ovp.dresel.systems/api-na/interpreter';
const admit = robotsAdmission({ record: ({ url, status }) => log({ robots: url, status }) });
const show = (value, url, proof) => ({ value, url, proof });
const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const capture = (name, data) => writeFile(out + '/' + name + '.json', JSON.stringify(data, null, 2) + '\n');
let osm = [];
try {
  const names = cards.map(({ name }) => name.split(/\s+/).slice(0, 2).join(' ').replace(/[^\w -]/g, ''));
  const query = '[out:json][timeout:18];nwr["name"~"^(' + names.join('|') +
    ')",i](33.60,-84.80,34.15,-84.12);out center tags;';
  const url = endpoint + '?' + new URLSearchParams({ data: query });
  await admit(url);
  await swapReady();
  await wait(1100);
  const result = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(27000) });
  log({ overpass: url, status: result.status });
  if (!result.ok) throw Error('Overpass HTTP ' + result.status);
  const data = await result.json();
  osm = data.elements;
  await capture('overpass', data);
} catch (error) { log({ overpassError: error.message }); }

function mapped(card) {
  const row = { name: show(card.name, card.card.url, card.card.name) };
  for (const [key, attr] of [['location', 'address'], ['website', 'authority'], ['phone', 'phone:tel:']]) {
    const field = card.card.fields.find(field => field.key.startsWith(attr));
    if (field?.display && (key !== 'website' || field.url)) {
      row[key] = show(key === 'website' ? field.url : field.display, card.card.url,
        [field.label?.trim(), field.url].filter(Boolean).join(' | '));
    }
  }
  const rating = card.listing.match(/^(\d\.\d)\(([\d,]+)\)$/m);
  if (rating) row.rating = show(rating[1], card.url, card.name + ' | ' + rating[0]);
  const coords = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(card.url);
  if (!coords) return row;
  const [, lat, lon] = coords.map(Number);
  const canon = value => norm(value).replace(/(?:company|atlanta|atl|co)$/g, '');
  const nearby = osm.map(element => {
    const position = element.center ?? element;
    const degrees = Math.hypot(position.lat - lat, (position.lon - lon) * 0.83);
    return { element, meters: Math.round(degrees * 111_000) };
  }).filter(({ element, meters }) => meters < 150 && canon(element.tags.name) === canon(card.name))
    .sort((a, b) => a.meters - b.meters);
  if (nearby.length) {
    const { element, meters } = nearby[0];
    const { type, id, tags } = element;
    row.osm = show(tags.name, 'https://www.openstreetmap.org/' + type + '/' + id,
      JSON.stringify({ element: type + '/' + id, tags, position: element.center ?? { lat: element.lat, lon: element.lon }, metersFromMaps: meters }));
  }
  return row;
}

async function contactEvidence(tab) {
  await tab.healthy();
  return tab.page.evaluate(() => {
    const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
    return {
      url: location.href, title: document.title,
      lines: document.body.innerText.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 400),
      links: [...document.querySelectorAll('a[href]')].filter(visible)
        .map(el => ({ text: el.innerText.trim(), href: el.href }))
        .filter(link => link.href.startsWith('mailto:') || /contact|get in touch/i.test(link.text)),
      forms: [...document.forms].filter(visible).map(form => [...form.elements].filter(visible).map(el =>
        el.labels?.[0]?.innerText.trim() || el.placeholder || el.name || el.getAttribute('aria-label') ||
        (el.tagName === 'TEXTAREA' ? 'Message' : '')).filter(Boolean)),
    };
  });
}

const email = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
function recordContact(row, page) {
  const mail = page.links.find(link => link.href.startsWith('mailto:') && email.test(link.href));
  const line = page.lines.find(text => email.test(text) && !/example\.(com|org)|email@domain/i.test(text));
  const address = (mail?.href ?? line ?? '').match(email)?.[0];
  if (address && !/example\.(com|org)|email@domain/i.test(address)) {
    row.email ??= show(address, page.url, mail ? [mail.text, mail.href].filter(Boolean).join(' | ') : line);
  }
  const form = page.forms.find(labels => labels.some(label => /email/i.test(label)) &&
    labels.some(label => /message|comment|description|tell us/i.test(label)));
  if (form) row.contactForm ??= show(page.url, page.url, 'Visible form controls: ' + form.join(', '));
}

const snapshot = { title: 'Atlanta specialty coffee search', status: 'Reading Maps cards and business websites.', rows: [] };
const directory = await mkdtemp(join(tmpdir(), 'fc-f33-leads-'));
const save = () => saveLeads(join(directory, 'leads.json'), snapshot);
let sites, dashboard, server, panel;
try {
  await save();
  await mkdir(out + '/captures', { recursive: true });
  await swapReady();
  sites = await visionBrowser({ headed: true, paceMs: 1200, videoDir, admit, record: log });
  server = await startServer({ directory, port: 0, model: false, cloudVerification: false });
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  dashboard = await chromium.launch({ headless: false, env: { ...process.env, DISPLAY: ':0' }, args: ['--ozone-platform=x11'] });
  const context = await dashboard.newContext({ viewport: { width: 1200, height: 780 },
    recordVideo: { dir: videoDir, size: { width: 1200, height: 780 } } });
  panel = await context.newPage();
  await panel.addInitScript(value => sessionStorage.setItem('hopper-dashboard-token', value), token);
  await panel.goto(server.url + '/#leads');
  await panel.getByText('No businesses recorded.').waitFor();
  log({ start: Date.now(), pressure: await hostPressure() });
  for (const card of cards) {
    const row = mapped(card);
    const pages = [];
    const tab = row.website && await sites.tab();
    const file = 'captures/' + norm(card.name);
    try {
      if (tab) {
        const home = new URL(row.website.value);
        home.protocol = 'https:';
        await tab.open(home.href);
        await wait(900);
        const first = await contactEvidence(tab);
        pages.push(first);
        recordContact(row, first);
        const hostname = new URL(first.url).hostname.replace(/^www\./, '');
        const contact = first.links.find(link => {
          const url = URL.parse(link.href);
          return url?.protocol === 'https:' && url.hostname.replace(/^www\./, '') === hostname &&
            url.pathname !== new URL(first.url).pathname && /contact|get in touch/i.test(link.text);
        });
        if (contact && !row.contactForm) {
          await tab.open(contact.href);
          await wait(850);
          const second = await contactEvidence(tab);
          pages.push(second);
          recordContact(row, second);
        }
        if (row.email || row.contactForm) {
          const image = await tab.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await writeFile(out + '/' + file + '.png', Buffer.from(image.data, 'base64'));
          await wait(1300);
        }
      }
    } catch (error) {
      pages.push({ error: error.message.split('\n')[0] });
    } finally {
      if (tab) {
        await tab.close();
        log({ site: card.name, pages: pages.length, email: Boolean(row.email), form: Boolean(row.contactForm),
          video: await tab.video.path() });
      }
      await capture(file, pages);
    }
    snapshot.rows.push(row);
    snapshot.status = snapshot.rows.length + ' Maps cards checked.';
    await save();
    await capture('leads', snapshot);
    await writeFile(out + '/atlanta-roasters.csv', leadCsv(snapshot.rows, [...leadFields, 'rating']));
  }
  await panel.getByText(snapshot.status).waitFor();
  await wait(2600);
  await panel.screenshot({ path: out + '/leads-dashboard.png' });
  await context.close();
  log({ dashboard: await panel.video().path(), rows: snapshot.rows.length, audit: sites.counts });
} finally {
  await dashboard?.close();
  await sites?.close();
  await server?.close();
  await rm(directory, { recursive: true, force: true });
}
