import { createHash } from 'node:crypto';
import { link, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [source, destination, name] = process.argv.slice(2);
const variants = {
  'category-label': (body, url) => url.pathname.endsWith('/static') || url.pathname.endsWith('/computers')
    ? body.replace(/>\s*Computers\s*</g, '>Computing<') : body,
  'product-link': (body, url) => /\/computers\/(?:laptops|tablets)$/.test(url.pathname)
    ? body.replace(/(<a\b[^>]*class=")title(?=[\s"])/g, '$1product-title') : body,
  'price-markup': (body, url) => url.pathname.includes('/product/')
    ? body.replace(/class="price(?=\s)/g, 'class="product-price') : body,
};
const networkVariants = {
  'greenhouse-location-label': ['greenhouse', (body, url) => url.pathname.includes('/jobs/') ||
    /\/job_post\.[^/]+\.json$/.test(url.pathname) ? body.replaceAll('Location (City)', 'City of residence') : body],
  'greenhouse-source-option': ['greenhouse', (body, url) => url.pathname.includes('/jobs/') ?
    body.replace('"value":760214377,"label":"LinkedIn"', '"value":760214377,"label":"LinkedIn job posting"') : body],
  'greenhouse-resume-label': ['greenhouse', (body, url) => url.pathname.includes('/jobs/') ?
    body.replaceAll('Resume/CV', 'Resume or CV') : body],
  'hockey-search-label': ['hockey', body => body.replaceAll('Search for Teams', 'Filter by Team')],
  'hockey-pagination-class': ['hockey', body => body.replaceAll('class="pagination"', 'class="result-pages"')],
  'hockey-wins-class': ['hockey', (body, url) => url.searchParams.get('page_num') === '2' ?
    body.replaceAll('class="wins"', 'class="victories"') : body],
};
if (!source || !destination || !(Object.hasOwn(variants, name) || Object.hasOwn(networkVariants, name))) {
  throw Error('Pass original replay, changed replay and a variant name.');
}
const original = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
const [site, change] = networkVariants[name] ?? ['tables', variants[name]];
const entry = new URL(original.status[site].entry);
const changed = [];
await mkdir(destination, { recursive: true });
const network = original.network?.[site];
const records = network ?? original.resources;
for (const [key, item] of Object.entries(records)) {
  const url = new URL(network ? key.slice(key.indexOf(' ') + 1) : key);
  const primary = url.origin === entry.origin && (!network || item.resourceType === 'Document');
  const translations = name === 'greenhouse-location-label' && url.hostname === 'job-boards.cdn.greenhouse.io' &&
    /\/job_post\.[^/]+\.json$/.test(url.pathname);
  if (primary || translations) {
    const path = join(source, item.sha256);
    const body = await readFile(path, 'utf8');
    const next = change(body, url);
    if (body !== next) {
      const sha256 = createHash('sha256').update(next).digest('hex');
      changed.push({ url: url.href, before: item.sha256, after: sha256 });
      await writeFile(join(destination, sha256), next);
      records[key] = { ...item, sha256, bytes: Buffer.byteLength(next) };
    }
  }
}
if (!changed.length) throw Error('The variant did not change the fixture');
if (name === 'greenhouse-source-option') {
  original.status.greenhouse.fieldAliases = { 'How did you initially hear about this job?': { 'LinkedIn job posting': 'LinkedIn' } };
}
const edited = new Set(changed.map(item => item.after));
for (const { sha256 } of [...Object.values(original.resources), ...Object.values(original.network ?? {}).flatMap(Object.values)]) {
  if (edited.has(sha256)) continue;
  try { await link(join(source, sha256), join(destination, sha256)); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}
await writeFile(join(destination, 'manifest.json'), JSON.stringify({ ...original, drift: { name, changed } }, null, 2) + '\n');
