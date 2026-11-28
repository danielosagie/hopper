import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [directory, output] = process.argv.slice(2);
if (!directory || !output) throw Error('Pass the trial directory and report JSON path.');
const read = path => readFile(path, 'utf8').then(JSON.parse);
const manifest = await read(join(directory, 'sample.json'));

async function result(phase, id) {
  try { return await read(join(directory, phase, id, 'result.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function median(rows, field) {
  const values = rows.map(row => row[field]).filter(Number.isFinite).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = (values.length - 1) / 2;
  return (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2;
}

function stats(matches, phase) {
  const rows = matches.map(row => row[phase]).filter(Boolean);
  const scored = rows.filter(row => typeof row.score === 'number');
  return { sampled: matches.length, recorded: rows.length, scored: scored.length,
    passed: scored.filter(row => row.score === 1).length, partial: scored.filter(row => row.score > 0 && row.score < 1).length,
    medianMs: median(scored, 'wallMs'), medianSteps: median(scored, 'steps'),
    medianLocalVisionCalls: median(scored, 'localVisionCalls'), medianOpusCalls: median(scored, 'opusCalls'),
    medianToolCalls: median(scored, 'toolCalls'), medianInputTokens: median(scored, 'inputTokens'),
    replayed: rows.filter(row => row.agentStatus === 'skill_replay').length };
}

const rows = await Promise.all(manifest.tasks.map(async task => {
  const phases = ['cold', 'warm', 'fixed'];
  const results = await Promise.all(phases.map(phase => result(phase, task.id)));
  return { task, ...Object.fromEntries(phases.map((phase, index) => [phase, results[index]])) };
}));
const groups = [['overall', rows]];
for (const datasetSite of new Set(rows.map(({ task }) => task.dataset + '/' + task.site))) {
  groups.push([datasetSite, rows.filter(({ task }) => task.dataset + '/' + task.site === datasetSite)]);
}
const summary = groups.map(([group, tasks]) => {
  const matched = tasks.filter(({ cold, warm }) => typeof cold?.score === 'number' && typeof warm?.score === 'number');
  return { group, cold: stats(tasks, 'cold'), warm: stats(tasks, 'warm'), fixed: stats(tasks, 'fixed'),
    matched: { cold: stats(matched, 'cold'), warm: stats(matched, 'warm') } };
});

function short(row) {
  if (!row) return null;
  const { answer: unusedAnswer, ...receipt } = row;
  return receipt;
}
const evidence = rows.map(({ task, cold, warm, fixed }) => ({
  id: task.id, cold: short(cold), warm: short(warm), fixed: short(fixed),
}));
await writeFile(output, JSON.stringify({ seed: manifest.seed, summary, evidence }, null, 2) + '\n');
