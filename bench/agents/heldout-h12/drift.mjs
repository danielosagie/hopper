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
if (!source || !destination || !Object.hasOwn(variants, name)) throw Error('Pass original replay, changed replay and a variant name.');
const original = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
const entry = new URL(original.status.tables.entry);
const changed = [];
await mkdir(destination, { recursive: true });
for (const [key, item] of Object.entries(original.resources)) {
  const url = new URL(key);
  const path = join(source, item.sha256);
  if (url.origin === entry.origin) {
    const body = await readFile(path, 'utf8');
    const next = variants[name](body, url);
    if (body !== next) {
      const sha256 = createHash('sha256').update(next).digest('hex');
      changed.push({ url: key, before: item.sha256, after: sha256 });
      await writeFile(join(destination, sha256), next);
      original.resources[key] = { ...item, sha256, bytes: Buffer.byteLength(next) };
      continue;
    }
  }
  try { await link(path, join(destination, item.sha256)); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}
if (!changed.length) throw Error('The variant did not change the fixture');
await writeFile(join(destination, 'manifest.json'), JSON.stringify({ ...original, drift: { name, changed } }, null, 2) + '\n');
