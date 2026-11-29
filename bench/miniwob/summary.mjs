import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { modelSpec } from '../../cli/agent-model.mjs';

const directory = resolve(process.argv[2] ?? '.');
const read = path => readFile(join(directory, path), 'utf8').then(JSON.parse);
const optional = operation => operation.catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
const { sample, models, smoke } = await read('campaign.json');
if (smoke) throw Error('Use a scored campaign directory.');
const phases = ['cold', 'warm'];
const types = [...new Set(sample.tasks.map(row => row.type))];
const records = (await Promise.all(models.flatMap(spec => {
  const { provider, name } = modelSpec(spec);
  return sample.tasks.flatMap(({ task }) => sample.seeds.flatMap(seed =>
    phases.map(phase => optional(read(join(provider + '-' + encodeURIComponent(name), task, String(seed), phase + '.json'))))));
}))).filter(Boolean);
const batches = (await Promise.all((await optional(readdir(join(directory, 'batches'))) ?? [])
  .filter(file => file.endsWith('.json')).sort().map(file => read(join('batches', file)))));
const stop = await optional(read('local-stop.json'));

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const seconds = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(2) : 'n/a';
function table(headers, rows) {
  return [headers, headers.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |').join('\n');
}
function score(rows) {
  return rows.length ? (100 * rows.filter(row => row.score === 1).length / rows.length).toFixed(1) + '%' : 'n/a';
}

const overall = [], categories = [];
for (const model of models) {
  for (const phase of phases) {
    const observed = records.filter(record => record.model === model && record.phase === phase);
    const scored = observed.filter(record => Number.isFinite(record.score));
    const batched = scored.filter(record => record.batchId);
    overall.push([model, phase, scored.length + ' / ' + sample.tasks.length * sample.seeds.length, score(scored),
      scored.length - batched.length, batched.filter(row => row.outcome === 'timeout').length, seconds(median(batched.map(row => row.taskMs)))]);
    categories.push([model, phase, ...types.map(type => {
      const rows = scored.filter(record => record.type === type);
      const planned = sample.tasks.filter(row => row.type === type).length * sample.seeds.length;
      return rows.length + ' / ' + planned + ' · ' + score(rows);
    })]);
  }
}

console.log(table(['Model', 'Pass', 'Scored / planned', 'Success', 'Original receipts', 'Batched timeouts', 'Batched median episode (s)'], overall));
console.log('\n### By category\n');
console.log(table(['Model', 'Pass', ...types], categories));
if (stop) console.log('\n' + stop.model + ' stopped at ' + stop.scored + ' cold scores with ' + stop.successes + ' successes.');
console.log('\n### Session startup by batch\n');
console.log(table(['Started (UTC)', 'Model', 'Pass', 'Scored / queued', 'Startup (s)', 'First next (s)', 'Error'],
  batches.map(batch => [batch.startedAt, batch.model, batch.phase,
    (batch.completed ?? records.filter(record => record.batchId === batch.id).length) + ' / ' + batch.episodes.length,
    seconds(batch.startupMs), seconds(batch.firstNextMs),
    (batch.error ?? '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|')])));
