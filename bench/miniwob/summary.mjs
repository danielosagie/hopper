import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const directory = resolve(process.argv[2] ?? '.');
const read = path => readFile(join(directory, path), 'utf8').then(JSON.parse);
const { sample, models, smoke } = await read('campaign.json');
if (smoke) throw Error('Use a scored campaign directory.');
const files = (await readdir(directory, { recursive: true })).filter(path => /\/(cold|warm)\.json$/.test(path));
const records = await Promise.all(files.map(read));
const types = [...new Set(sample.tasks.map(row => row.type))];

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : null;
}

const format = (value, digits = 0) => value == null ? 'n/a' : value.toFixed(digits);
const seconds = ms => ms == null ? null : ms / 1000;
const table = rows => rows.map(row => '| ' + row.join(' | ') + ' |').join('\n');
const overall = [['Model', 'Pass', 'Scored / planned', 'Success', 'Tool calls', 'Startup (s)', 'Task (s)',
  'Input tokens', 'Output tokens', 'Cost (USD)']];
const byType = [['Model', 'Pass', 'Category', 'Scored / planned', 'Success']];
overall.push(overall[0].map(() => '---'));
byType.push(byType[0].map(() => '---'));
for (const model of models) {
  for (const phase of ['cold', 'warm']) {
    const scored = records.filter(row => row.model === model && row.phase === phase && row.score !== null);
    const rate = rows => rows.length ? 100 * rows.reduce((sum, row) => sum + row.score, 0) / rows.length : null;
    const percentage = rows => rows.length ? format(rate(rows), 1) + '%' : 'n/a';
    const field = (key, digits) => format(median(scored.map(row => row[key])), digits);
    overall.push([model, phase, scored.length + ' / ' + sample.tasks.length * sample.seeds.length, percentage(scored), field('toolCalls', 1),
      format(seconds(median(scored.map(row => row.startupMs))), 2), format(seconds(median(scored.map(row => row.taskMs))), 2),
      format(median(scored.map(row => row.tokens?.input))), format(median(scored.map(row => row.tokens?.output))),
      field('costUsd', 4)]);
    for (const type of types) {
      const rows = scored.filter(row => row.type === type);
      byType.push([model, phase, type, rows.length + ' / ' + sample.tasks.filter(row => row.type === type).length * sample.seeds.length,
        percentage(rows)]);
    }
  }
}
console.log(table(overall) + '\n\n' + table(byType));
