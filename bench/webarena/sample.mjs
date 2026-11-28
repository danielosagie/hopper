import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const seed = 'hopper-f31-2026-11-28';
export const strata = [
  { dataset: 'webarena', site: 'shopping_admin', count: 25, file: 'config_files/test.raw.json' },
  { dataset: 'webarena', site: 'gitlab', count: 25, file: 'config_files/test.raw.json' },
  { dataset: 'webarena', site: 'reddit', count: 25, file: 'config_files/test.raw.json' },
  { dataset: 'visualwebarena', site: 'reddit', count: 25, file: 'config_files/vwa/test_reddit.raw.json' },
];

const hash = value => createHash('sha256').update(value).digest('hex');

export async function sample(root) {
  const rows = [];
  for (const { dataset, site, count, file } of strata) {
    const source = await readFile(join(root, dataset, file), 'utf8');
    const eligible = JSON.parse(source).filter(task => task.sites.length === 1 && task.sites[0] === site);
    const ranked = eligible.map(task => {
      const id = dataset + '/' + site + '/' + task.task_id;
      return { id, rank: hash(seed + '/' + id), dataset, site, task };
    });
    if (ranked.length < count) throw Error('Upstream dataset has too few tasks for ' + dataset + '/' + site);
    ranked.sort((a, b) => a.rank.localeCompare(b.rank));
    rows.push(...ranked.slice(0, count).map(row => ({ ...row, sourceSha256: hash(source) })));
  }
  return rows;
}
