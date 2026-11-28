// Search a map and export the visible business names with their source URLs.
import { leadCsv } from '../src/lead-evidence.mjs';
import { visionBrowser } from '../src/vision-browser.mjs';
import { placeUrl } from '../src/vision-maps.mjs';
import { visionSession } from '../src/vision.mjs';
import { liveUrl } from './lib/hopper.mjs';

const live = liveUrl();
const base = 'https://www.google.com/maps';
const query = 'Bike shops in Atlanta';
const search = placeUrl(base, query);
const offline = new Map([
  [base, '<h1>Map search</h1>'],
  [search, '<h1>Map results</h1><h2>Juniper Cycles</h2><h2>Peachtree Bike Repair</h2>'],
]);
const browser = await visionBrowser({ offline: live ? undefined : offline });
try {
  const map = visionSession(await browser.tab(), { ocr: null });
  await map.open(live ?? base);
  if (!live) {
    const step = await map.act({ op: 'flyTo', place: query });
    if (!step.check.pass) throw Error('The map search did not open.');
  }
  const { labels } = await map.act({ op: 'readVisibleLabels' });
  const names = live ? labels : labels.filter(label => label !== 'Map results');
  if (!names.length) throw Error('The map returned no visible labels.');
  console.log(leadCsv(names.map(value => ({ name: { value, url: live ?? search, proof: 'Visible map label' } })), ['name']).trimEnd());
} finally {
  await browser.close();
}
