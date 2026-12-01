import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import baseSample from '../miniwob/sample.json' with { type: 'json' };
import { fixtureKinds } from './fixtures.mjs';

const execute = promisify(execFile);
const categories = [
  ['click', /^(click|choose-list|ascending-numbers|number-checkboxes|multi-layouts|multi-orderings)/],
  ['typing', /^(enter-text|focus-text|copy-paste|text-editor|unicode-test)/],
  ['manipulation', /^(drag|draw|highlight-text|resize-textarea|use-)/],
  ['dates', /^(enter-date|enter-time|daily-calendar|book-flight)/],
  ['search', /^(search-engine|phone-book|navigate-tree|read-table|scroll-text)/],
  ['forms', /^(buy-ticket|order-food|sign-agreement|stock-market)/],
];
const kindFor = new Map(baseSample.tasks.map(row => [row.task, row.type]));
const simulatedCredentials = /^(?:login-user|enter-password)(?:-|$)/;
const sha = value => createHash('sha256').update(value).digest('hex');
const scheduleSeed = 'hopper-teacher-2026-11-30';

export function checkPlanExtension(previous, next) {
  const { episodes: previousEpisodes, ...previousSettings } = previous;
  const { episodes: nextEpisodes, ...nextSettings } = next;
  if (JSON.stringify(previousSettings) !== JSON.stringify(nextSettings)) {
    throw Error('The existing output uses a different training plan or deadline.');
  }
  const planned = new Map(nextEpisodes.map(episode => [episode.episodeId, JSON.stringify(episode)]));
  if (previousEpisodes.some(episode => planned.get(episode.episodeId) !== JSON.stringify(episode))) {
    throw Error('The new schedule removed or changed an existing episode.');
  }
}

export async function frozenPlan(shared, checkout, smoke = false) {
  const directory = join(shared, 'heldout');
  const freeze = (await readFile(join(directory, 'FROZEN'), 'utf8')).trim();
  if (!/^[a-f0-9]{40}$/.test(freeze)) throw Error('The L1 freeze marker must identify a commit.');
  const names = ['heldout/miniwob.json', 'heldout/web.json', 'heldout/forms.json', 'heldout/desktop.json', 'harness.md'];
  const evidence = await Promise.all(names.map(async name => {
    const bytes = await readFile(join(shared, name), 'utf8');
    const { stdout } = await execute('git', ['show', freeze + ':l-shared/' + name]);
    if (stdout !== bytes) throw Error('The published freeze changed: ' + name);
    return bytes;
  }));
  const inventory = JSON.parse(evidence[0]);
  const { stdout: revision } = await execute('git', ['-C', checkout, 'rev-parse', 'HEAD']);
  if (inventory.revision !== baseSample.revision || revision.trim() !== inventory.revision) {
    throw Error('Use the Farama revision in the L1 freeze.');
  }
  const registration = await readFile(join(checkout, 'miniwob/registration.py'), 'utf8');
  const registered = new Set([...registration.matchAll(/id="miniwob\/([a-z0-9-]+)-v1"/g)].map(([, task]) => task));
  const excluded = new Set([...inventory.tasks.map(row => row.task), ...inventory.excludedVariants]);
  const allowed = [...new Set([...inventory.trainingAllowed, ...inventory.otherTrainingAllowed])];
  for (const task of allowed) {
    if (!registered.has(task) || excluded.has(task) ||
      inventory.heldOutFamilies.some(family => task === family || task.startsWith(family + '-'))) {
      throw Error('The L1 training allowlist contains an invalid or held-out MiniWoB++ task: ' + task);
    }
  }
  const mini = allowed.filter(task => !simulatedCredentials.test(task));
  const buildEpisodes = (source, tasks, variants) => {
    const rows = [];
    for (let variant = 0; variant < variants; variant++) {
      const ordered = tasks.map(task => [sha(scheduleSeed + '/' + source + '/' + task + '/' + variant), task])
        .sort(([a], [b]) => a.localeCompare(b));
      for (const [hash, task] of ordered) {
        // The eight-digit prefix is a deterministic unsigned 32-bit episode seed.
        const seed = Number.parseInt(hash.slice(0, 8), 16);
        const kind = source === 'miniwob' ? kindFor.get(task) ??
          categories.find(([, pattern]) => pattern.test(task))?.[0] ?? 'reasoning' : task;
        rows.push({ source, kind, task, seed, episodeId: [source, task, seed].join('/') });
      }
    }
    if (new Set(rows.map(row => row.episodeId)).size !== rows.length) throw Error('The episode schedule has duplicate seeds.');
    return rows;
  };
  if (smoke && !mini.includes('click-button')) throw Error('The smoke task must be training-allowed.');
  return {
    freeze, faramaRevision: inventory.revision, scheduleSeed, smoke,
    model: 'gpt-6.2-sol', serviceTier: 'ultrafast',
    episodes: [
      ...buildEpisodes('miniwob', smoke ? ['click-button'] : mini, smoke ? 1 : 500),
      ...buildEpisodes('synthetic', smoke ? [] : fixtureKinds, smoke ? 0 : 2400),
    ],
  };
}
