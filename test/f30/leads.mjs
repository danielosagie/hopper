import { hopperEnv } from '../../src/env.mjs';
import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from '../../server/index.mjs';
import { leadCsv, saveLeads } from '../../src/lead-evidence.mjs';
import { hostPressure } from '../../src/timing.mjs';
import { visionBrowser } from '../../src/vision-browser.mjs';

const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const logger = record => console.log(JSON.stringify(record));
const candidates = JSON.parse(await readFile(new URL('./leads-input.json', import.meta.url)));
const osmData = JSON.parse(await readFile(join(out, 'overpass.json')));
const directory = await mkdtemp(join(tmpdir(), 'fc-leads-'));
const count = [];
const snapshot = { title: 'Atlanta specialty coffee roasters',
  status: 'Maps returned no cards. Reading business websites and checking OpenStreetMap.', rows: [] };
const save = () => saveLeads(join(directory, 'leads.json'), snapshot);
const siteBrowser = await visionBrowser({ headed: true, paceMs: 3500, record: logger });
let dashboard, service;
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const source = (value, url, proof) => ({ value, url, proof });
const plain = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const emailPattern = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const phonePattern = /(?:\+?1[-.\s])?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]\d{4}\b/;
try {
  await save();
  await mkdir(join(out, "captures"), { recursive: true });
  service = await startServer({ directory, port: 0, model: false, cloudVerification: false });
  const credential = (await readFile(service.tokenPath, 'utf8')).trim();
  dashboard = await chromium.launch({ headless: false, env: { ...process.env, DISPLAY: ':0' },
    args: ['--ozone-platform=x11', '--window-size=1220,900'] });
  const context = await dashboard.newContext({ viewport: { width: 1200, height: 780 }, recordVideo: { dir: videoDir, size: { width: 1200, height: 780 } } });
  const panel = await context.newPage();
  await panel.addInitScript(token => sessionStorage.setItem('hopper-dashboard-token', token), credential);
  await panel.goto(service.url + '/#leads');
  logger({ started: Date.now(), pressure: await hostPressure() });
  for (const candidate of candidates) {
    const started = Date.now();
    const tab = await siteBrowser.tab();
    const pages = [];
    const row = {};
    const known = osmData.elements.find(el => el.id === candidate.osmId);
    if (known) {
      const { id, type, tags, center, lat, lon } = known;
      const place = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
      row.osm = source(place ? tags.name + ', ' + place : tags.name, 'https://www.openstreetmap.org/' + type + '/' + id,
        JSON.stringify({ element: type + '/' + id, coordinates: center ?? { lat, lon }, name: tags.name,
          branch: tags.branch, housenumber: tags['addr:housenumber'], street: tags['addr:street'] }));
    }
    try {
      for (const url of candidate.urls) {
        try {
          await tab.open(url);
          await wait(1450);
          await tab.healthy();
          const data = await tab.page.evaluate(() => {
            const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
            return {
              title: document.title, href: location.href,
              lines: document.body.innerText.split('\n').map(line => line.trim()).filter(Boolean),
              links: [...document.querySelectorAll('a[href]')].filter(visible).map(a => ({ text: a.innerText.trim(), href: a.href }))
                .filter(a => /^(?:mailto:|tel:)/.test(a.href) || /contact|locations|cafes/i.test(a.text)),
              forms: [...document.forms].filter(f => visible(f) && [...f.elements].some(el => visible(el) &&
                (el.tagName === 'TEXTAREA' || /message|comment/i.test(el.name))))
                .map(f => [...f.elements].filter(visible).map(el => el.labels?.[0]?.innerText.trim() || el.placeholder || el.name || el.innerText).filter(Boolean)),
            };
          });
          pages.push(data);
          const name = data.lines.find(line => plain(line) === plain(candidate.name)) ||
            [data.title, ...data.lines].find(line => plain(candidate.name).length > 5 && plain(line).includes(plain(candidate.name)));
          if (name && name.length < 180) {
            row.name ??= source(candidate.name, data.href, name);
            row.website ??= source(new URL(data.href).origin, data.href, 'Page title: ' + data.title);
          }
          const index = data.lines.findIndex(line => clean(line).toLowerCase().includes(candidate.street.toLowerCase()));
          if (index >= 0) {
            const street = data.lines[index];
            const continuation = /\b(?:Atlanta|Decatur),?\s+(?:GA|Georgia)\b/i.test(data.lines[index + 1] ?? '') ? ' ' + data.lines[index + 1] : '';
            row.location ??= source(clean(street + continuation), data.href, street + continuation);
          }
          for (const field of ['email', 'phone']) {
            const scheme = field === 'email' ? 'mailto:' : 'tel:';
            const pattern = field === 'email' ? emailPattern : phonePattern;
            const link = data.links.find(a => a.href.startsWith(scheme) && (pattern.test(a.text) || (field === 'email' && pattern.test(a.href))));
            const line = data.lines.find(line => pattern.test(line));
            const found = (link?.text || line || link?.href || '').match(pattern)?.[0] ?? link?.href.slice(scheme.length).split('?')[0];
            if (found) row[field] ??= source(found, data.href, link ? [link.text, link.href].filter(Boolean).join(' | ') : line);
          }
          const form = data.forms.find(labels => labels.some(label => /email/i.test(label)));
          if (form && /contact/i.test(new URL(data.href).pathname + data.title)) {
            row.contactForm ??= source(data.href, data.href, 'Visible form controls: ' + form.join(', '));
          }
        } catch (error) {
          pages.push({ url, error: error.message });
          if (/gate|verification/i.test(error.message)) break;
        }
      }
      const file = candidate.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
      await writeFile(join(out, 'captures', 'lead-' + file + '.json'), JSON.stringify({ candidate, pages }, null, 2) + '\n');
      if (row.name && row.location) {
        snapshot.rows.push(row);
        snapshot.status = snapshot.rows.length + ' businesses with website proof. Google Maps returned no cards.';
        await save();
      }
      count.push({ name: candidate.name, pages: pages.length, accepted: Boolean(row.name && row.location), ms: Date.now() - started });
      logger({ name: candidate.name, row, count: snapshot.rows.length, ms: Date.now() - started });
    } finally { await tab.close(); }
    await wait(1600);
  }
  await writeFile(join(out, 'leads.json'), JSON.stringify(snapshot, null, 2) + '\n');
  await writeFile(join(out, 'atlanta-roasters.csv'), leadCsv(snapshot.rows));
  await wait(3000);
  await panel.screenshot({ path: join(out, 'leads-dashboard.png') });
  const visibleRows = await panel.locator('tbody tr').count();
  await context.close();
  logger({ done: Date.now(), visibleRows, count, video: await panel.video().path(), audit: siteBrowser.counts });
} finally {
  await dashboard?.close();
  await siteBrowser.close();
  await service?.close();
  await rm(directory, { recursive: true, force: true });
}
