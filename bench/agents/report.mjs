import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tasks } from './tasks.mjs';

const [directory, output] = process.argv.slice(2);
if (!directory || !output) throw Error('Pass the benchmark directory and the report data directory.');
const labels = { hopper: 'Hopper', playwriter: 'Playwriter', playwright: 'Playwright MCP' };
const phases = ['cold', 'warm'];
const tools = Object.keys(labels);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const list = path => readdir(path).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
const publishedFields = ['task', 'category', 'tool', 'phase', 'repeat', 'model', 'wallMs', 'status', 'turns',
  'inputTokens', 'outputTokens', 'toolCalls', 'deliveredCalls', 'toolErrors', 'success', 'reason', 'namespace',
  'extension', 'form', 'app', 'visits', 'attempts', 'savedPlans', 'warmSeed', 'cacheHits'];
const publicRow = row => Object.fromEntries(publishedFields.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
const rows = [];

for (const phase of phases) {
  for (const task of tasks) {
    for (const tool of tools) {
      const path = join(directory, phase, task.id, tool);
      for (const repeat of (await list(path)).filter(name => /^\d+$/.test(name)).sort()) {
        const runPath = join(path, repeat);
        const resultFile = join(runPath, 'result.json');
        const row = await json(resultFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (!row) continue;
        const cleaned = publicRow(row);
        if (task.expected && row.answer && row.success) cleaned.answer = task.expected;
        if (cleaned.form) delete cleaned.form.target;
        for (const attempt of cleaned.attempts ?? []) delete attempt.target;
        rows.push(cleaned);
      }
    }
  }
}

const format = value => value === null ? 'n/a' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
function median(values) {
  values = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!values.length) return null;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}
function stats(selection) {
  const scored = selection.filter(row => row.status !== 'infrastructure');
  const ms = median(scored.map(row => row.wallMs));
  return [
    scored.length ? scored.filter(row => row.success).length + '/' + scored.length : 'n/a',
    format(ms === null ? null : ms / 1000), format(median(scored.map(row => row.inputTokens))),
    format(median(scored.map(row => row.outputTokens))), format(median(scored.map(row => row.turns))),
    format(median(scored.map(row => row.toolCalls))), scored.filter(row => row.attempts?.length).length,
    selection.length - scored.length,
  ].join(' | ');
}
const columns = 'Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra';
const alignment = '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';
const cold = rows.filter(row => row.phase === 'cold');
const warm = rows.filter(row => row.phase === 'warm');
const sections = [];
sections.push('## Cold totals\n\n| Tool | ' + columns + ' |\n| --- ' + alignment + '\n' +
  tools.map(tool => '| ' + labels[tool] + ' | ' + stats(cold.filter(row => row.tool === tool)) + ' |').join('\n'));

for (const category of new Set(tasks.map(task => task.category))) {
  const table = ['## ' + category[0].toUpperCase() + category.slice(1), '',
    '| Task | Tool | ' + columns + ' |', '| --- | --- ' + alignment];
  for (const task of tasks.filter(task => task.category === category)) {
    for (const tool of tools) {
      const selection = cold.filter(row => row.task === task.id && row.tool === tool);
      const detail = category === 'canvas' && tool === 'hopper' ? 'Hopper, no canvas MCP tools' : labels[tool];
      table.push('| ' + task.title + ' | ' + detail + ' | ' + stats(selection) + ' |');
    }
  }
  sections.push(table.join('\n'));
}
if (warm.length) {
  const table = ['## Hopper repeat pass', '', '| Task | Pass type | ' + columns + ' |', '| --- | --- ' + alignment];
  for (const task of tasks) {
    const selected = warm.filter(row => row.task === task.id);
    if (!selected.length) continue;
    const seedCount = selected.filter(row => row.warmSeed).length;
    const hits = selected.filter(row => row.cacheHits?.some(hit => hit.whole || hit.sections)).length;
    table.push('| ' + task.title + ' | Cold | ' + stats(cold.filter(row => row.task === task.id && row.tool === 'hopper')) + ' |');
    table.push('| ' + task.title + ' | Repeat, ' + seedCount + ' seeded, ' + hits + ' form hits | ' + stats(selected) + ' |');
  }
  sections.push(table.join('\n'));
}

const markdown = sections.join('\n\n') + '\n';
await mkdir(output, { recursive: true });
await writeFile(join(output, 'trials.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
await writeFile(join(output, 'tables.md'), markdown);
console.log('Recorded ' + cold.length + ' cold trials and ' + warm.length + ' Hopper repeat trials.');
