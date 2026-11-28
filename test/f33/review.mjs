import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { leadCsv, leadFields } from '../../src/lead-evidence.mjs';

const out = 'research/evidence/f33/';
const read = async path => JSON.parse(await readFile(out + path + '.json', 'utf8'));
const write = (path, value) => writeFile(out + path + '.json', JSON.stringify(value, null, 2) + '\n');
const leads = await read('leads');
const cards = await read('maps-cards');
const osm = await read('overpass');
const rows = leads.rows;
const find = name => rows.find(row => row.name.value === name);
const chrome = find('Chrome Yellow');
const chromePage = (await read('captures/chromeyellow')).find(page => page.url === chrome.contactForm.url);
const general = chromePage.links.find(link => link.href === 'mailto:info@chrome-yellow.com');
assert.ok(general && chromePage.lines.includes('info@chrome-yellow.com'));
chrome.email = { value: 'info@chrome-yellow.com', url: chromePage.url, proof: general.text + ' | ' + general.href };

for (const [name, id, meters, reason] of [
  ['For Five Coffee Atlanta', 13186535219, 35, 'Same street address and coffee shop name'],
  ['Chrome Yellow', 738377172, 5, 'Older trading name at the same map location'],
  ['Bellwood Coffee - Riverside', 11983467388, 19, 'Same house number and street at the Riverside location'],
]) {
  const el = osm.elements.find(el => el.id === id);
  assert.ok(el);
  find(name).osm = { value: el.tags.name, url: 'https://www.openstreetmap.org/' + el.type + '/' + id,
    proof: JSON.stringify({ element: el.type + '/' + id, tags: el.tags,
      position: el.center ?? { lat: el.lat, lon: el.lon }, metersFromMaps: meters, reason }) };
}

const check = [];
for (const [index, row] of rows.slice(0, 10).entries()) {
  const card = cards.find(card => card.name === row.name.value);
  const pages = await read('captures/' + row.name.value.toLowerCase().replace(/[^a-z0-9]/g, ''));
  assert.equal(card.card.name, row.name.value);
  assert.ok(card.listing.includes(row.rating.value + '('));
  for (const [key, item] of [['location', 'address'], ['website', 'authority'], ['phone', 'phone:tel:']]) {
    const field = card.card.fields.find(field => field.key.startsWith(item));
    assert.equal(row[key]?.value, key === 'website' ? field?.url : field?.display);
  }
  if (row.email) {
    const p = pages.find(page => page.url === row.email.url);
    assert.ok(p.links.some(link => link.href === 'mailto:' + row.email.value) || p.lines.some(line => line.includes(row.email.value)));
  }
  if (row.contactForm) {
    const p = pages.find(page => page.url === row.contactForm.value);
    assert.ok(p.forms.some(labels => row.contactForm.proof.endsWith(labels.join(', '))));
  }
  if (row.osm) {
    const id = Number(row.osm.url.split('/').pop());
    assert.equal(osm.elements.find(el => el.id === id).tags.name, row.osm.value);
  }
  check.push({ row: index + 1, business: row.name.value, screenshot: 'maps-cards/' + String(index + 1).padStart(2, '0') + '.png',
    values: Object.fromEntries(Object.entries(row).map(([key, evidence]) => [key, evidence.value])),
    checked: Object.keys(row).length });
}
await write('lead-hand-check', { order: 'First ten recorded Maps cards', rows: check,
  checkedValues: check.reduce((sum, row) => sum + row.checked, 0) });
await write('leads', leads);
await writeFile(out + 'atlanta-roasters.csv', leadCsv(rows, [...leadFields, 'rating']));
