import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dist = new URL('fixtures/dist/', import.meta.url);
const manifest = new URL('build-lock.json', import.meta.url);

async function digest() {
  const files = ['index.html', 'proof.txt', ...(await readdir(new URL('assets/', dist))).sort().map(name => 'assets/' + name)];
  return Object.fromEntries(await Promise.all(files.map(async file => {
    const bytes = await readFile(new URL(file, dist));
    return [file, { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }];
  })));
}

export async function verifyBuild() {
  const actual = await digest();
  const frozen = JSON.parse(await readFile(manifest, 'utf8'));
  if (JSON.stringify(actual) !== JSON.stringify(frozen)) throw Error('The production fixtures differ from the frozen build.');
  return actual;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--write') await writeFile(manifest, JSON.stringify(await digest(), null, 2) + '\n');
  else await verifyBuild();
}
