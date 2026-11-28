import { hopperEnv } from '../../src/env.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { leadCsv, leadFields } from '../../src/lead-evidence.mjs';

const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const initial = process.argv[2];
if (!initial) throw Error('Pass the dashboard snapshot from the live collection');
const snapshot = JSON.parse(await readFile(initial, 'utf8'));
const captures = new Map();
const osm = JSON.parse(await readFile(join(out, 'overpass.json'), 'utf8')).elements;
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
async function captured(name) {
  if (!captures.has(name)) {
    const { pages } = JSON.parse(await readFile(join(out, 'captures', 'lead-' + slug(name) + '.json'), 'utf8'));
    captures.set(name, pages.filter(page => page.href && !page.lines.some(line => /site owner may have set restrictions/i.test(line))));
  }
  return captures.get(name);
}
function datum(page, value, proof) {
  assert.ok(page.title.includes(proof) || page.lines.includes(proof));
  return { value, url: page.href, proof };
}
const find = name => snapshot.rows.find(row => row.name.value === name);
const chromeName = 'Chrome Yellow Trading Co.';
const [chromeContact, chromeHome] = await captured(chromeName);
const chromeOsm = osm.find(row => row.id === 738377172);
snapshot.rows.push({
  name: { value: chromeName, url: 'https://www.openstreetmap.org/way/738377172', proof: 'name=' + chromeOsm.tags.name },
  location: datum(chromeContact, '501 Edgewood Ave SE, Atlanta, GA 30312', '501 Edgewood Ave SE, Atlanta, GA 30312'),
  website: datum(chromeHome, 'https://chrome-yellow.com', chromeHome.title),
  osm: { value: chromeOsm.tags.name, url: 'https://www.openstreetmap.org/way/738377172',
    proof: JSON.stringify({ element: 'way/738377172', name: chromeOsm.tags.name, coordinates: chromeOsm.center }) },
  email: datum(chromeContact, 'coffee@chrome-yellow.com', 'coffee@chrome-yellow.com'),
  phone: datum(chromeHome, '470.355.1340', '470.355.1340'),
});
const [opo] = await captured('Opo Coffee');
const opoOsm = osm.find(row => row.id === 12957236864);
snapshot.rows.push({
  name: datum(opo, 'Opo Coffee', opo.title),
  location: datum(opo, '314 E. Howard Avenue, Decatur, GA 30030', '314 E. Howard Avenue • Decatur, GA 30030'),
  website: datum(opo, 'https://opocoffee.com', opo.title),
  osm: { value: 'Opo Coffee, 314 East Howard Avenue', url: 'https://www.openstreetmap.org/node/12957236864',
    proof: JSON.stringify({ element: 'node/12957236864', name: opoOsm.tags.name, street: opoOsm.tags['addr:street'],
      number: opoOsm.tags['addr:housenumber'], craft: opoOsm.tags.craft }) },
  phone: datum(opo, '770-676-2739', '770-676-2739'),
});
const [raaniContact, raaniHome] = await captured('RAANI');
assert.deepEqual(raaniContact.forms[0], ['Name', 'Email *', 'Phone number', 'Comment', 'Send']);
snapshot.rows.push({
  name: datum(raaniHome, 'RAANI', 'WELCOME TO RAANI COFFEE'),
  location: datum(raaniHome, '720 Moreland Avenue Southeast, Georgia, 30316', '720 Moreland Avenue Southeast, Georgia, 30316'),
  website: datum(raaniHome, 'https://raanicoffee.com', raaniHome.title),
  contactForm: { value: raaniContact.href, url: raaniContact.href, proof: 'Visible form controls: ' + raaniContact.forms[0].join(', ') },
});
const [dancingGoats] = await captured('Dancing Goats Coffee');
find('Dancing Goats Coffee').phone = datum(dancingGoats, '(404) 600-6547', 'PHONE NUMBER: (404) 600-6547');
const [sanFrancisco] = await captured('San Francisco Coffee Roasting Co.');
const street = sanFrancisco.lines.indexOf('1192 north highland ave');
assert.deepEqual(sanFrancisco.lines.slice(street, street + 3), ['1192 north highland ave', 'Atlanta Georgia', '30306 United States']);
assert.ok(sanFrancisco.links.some(link => link.href === 'tel:4048768816'));
const sf = find('San Francisco Coffee Roasting Co.');
sf.location = { value: '1192 North Highland Ave, Atlanta, GA 30306', url: sanFrancisco.href,
  proof: sanFrancisco.lines.slice(street, street + 3).join(' | ') };
sf.phone = datum(sanFrancisco, '4048768816', '4048768816');

const population = snapshot.rows.sort((a, b) => a.name.value.localeCompare(b.name.value));
snapshot.status = population.length + ' businesses with website or OpenStreetMap proof. Google Maps returned no cards.';
const reviewed = [];
for (const row of population.slice(0, 10)) {
  const name = row.name.value;
  const pages = await captured(name);
  const review = { name, fields: {} };
  for (const field of leadFields) {
    const cell = row[field];
    if (!cell) continue;
    if (cell.url.startsWith('https://www.openstreetmap.org/')) {
      const identifier = Number(cell.url.split('/').at(-1));
      const node = osm.find(item => item.id === identifier);
      assert.ok(node && cell.proof.includes(node.tags.name));
    } else {
      const page = pages.find(page => page.href === cell.url);
      assert.ok(page, 'Captured page for ' + name + ', ' + field);
      const plain = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');
      const haystack = [page.title, ...page.lines, ...page.links.flatMap(link => [link.text, link.href]),
        ...page.forms.map(labels => labels.join(', '))].join(' ');
      const needle = cell.proof.replace(/^(?:Page title:|Visible form controls:) /, '');
      assert.ok(plain(haystack).includes(plain(needle)), 'Quoted proof for ' + name + ', ' + field);
    }
    review.fields[field] = cell;
  }
  reviewed.push(review);
}
await writeFile(join(out, 'leads.json'), JSON.stringify(snapshot, null, 2) + '\n');
await writeFile(join(out, 'atlanta-roasters.csv'), leadCsv(population));
await writeFile(join(out, 'lead-hand-check.json'), JSON.stringify(reviewed, null, 2) + '\n');
console.log(JSON.stringify({ rows: population.length, checked: reviewed.length,
  values: reviewed.reduce((n, row) => n + Object.keys(row.fields).length, 0) }));
