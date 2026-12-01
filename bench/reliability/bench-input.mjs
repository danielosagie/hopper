import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const readJson = path => readFile(path, 'utf8').then(JSON.parse);
export const readLines = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
export const keyFor = ({ suite, task, seed }) => [suite, task, seed].join('/');
export const fromCheckout = (checkout, path) => import(pathToFileURL(resolve(checkout, path)).href);

export async function frozenManifest(campaign, suite) {
  const path = 'l-shared/heldout/' + suite + '.json';
  const freeze = (await readFile(join(campaign, 'l-shared/heldout/FROZEN'), 'utf8')).trim();
  const bytes = await readFile(join(campaign, path));
  const frozen = execFileSync('git', ['show', freeze + ':' + path]);
  if (!bytes.equals(frozen)) throw Error('Frozen inventory changed: ' + path);
  return { manifest: JSON.parse(bytes), freeze };
}

export function verifyMiniCheckout(checkout, manifest) {
  const revision = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (revision !== manifest.revision) throw Error('Use the MiniWoB++ checkout pinned by the freeze.');
}
