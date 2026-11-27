import { readFile } from 'node:fs/promises';
import { describeUrl } from '../../server/engine.mjs';

const file = name => readFile(new URL('../../fixtures/' + name, import.meta.url), 'utf8');
const [facebook, poshmark] = await Promise.all(['items.json', 'items-f2-poshmark.json'].map(async name => JSON.parse(await file(name))));

export const offline = await Promise.all([
  ['facebook', 'offline-facebook', 'offline', 'facebook.html', { ...facebook[0], photo: 'anorha-test.png' }, 7],
  ['poshmark', 'offline-poshmark', 'offline', 'poshmark.html', { ...poshmark[0], photo: 'anorha-test.png' }, 6],
  ['select2', 'custom-select2', 'custom', 'select2-offline.html', { state: 'California' }, 1],
  ['flatpickr', 'custom-flatpickr', 'custom', 'flatpickr-offline.html', { date: '2026-12-08' }, 1],
].map(async ([name, id, family, filename, data, expected]) => {
  const url = `https://fixture.invalid/${name}`;
  return { url, data, expected, entry: { url, id, family, company: name, fixture: name, html: await file(filename) } };
}));

const entries = new Map(offline.map(({ url, entry }) => [url, entry]));
export const resolveOffline = url => entries.get(url) ?? describeUrl(url);
