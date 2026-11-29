import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { solDefault } from '../codex.mjs';

const inventory = JSON.parse(await readFile(new URL('inventory.json', import.meta.url), 'utf8'));
const read = path => readFile(path, 'utf8').then(JSON.parse);

export async function readTrials(dirs) {
  const byKey = new Map();
  let commit;
  const meta = [];
  for (const dir of dirs) {
    const metadata = await read(join(dir, 'meta.json'));
    if (commit && metadata.frozenCommit !== commit) throw Error('The trial directories use different fixture commits.');
    commit = metadata.frozenCommit;
    meta.push(metadata);
    for (const file of await readdir(join(dir, 'rows'))) {
      if (!file.endsWith('.json')) continue;
      const row = await read(join(dir, 'rows', file));
      const previous = byKey.get(file);
      if (!previous || previous.infrastructureError) byKey.set(file, row);
    }
  }
  return { commit, meta, rows: [...byKey.values()] };
}

const median = values => {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const center = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
};
const numeric = values => values.filter(Number.isFinite);
const n = (value, places = 0) => value == null ? 'n/a' : value.toFixed(places);
const m = (rows, get) => median(numeric(rows.map(get)));

function group(rows, model, arm, split, expected) {
  const attempted = rows.filter(row => row.split === split && row.model === model && row.arm === arm);
  const scored = attempted.filter(row => typeof row.success === 'boolean');
  const reacted = scored.flatMap(row => row.reactionMs);
  return {
    model, arm, split, expected, attempted: attempted.length, scored: scored.length,
    infrastructure: attempted.length - scored.length, passes: scored.filter(row => row.success).length,
    wallSeconds: m(scored, row => row.wallMs / 1000), modelCalls: m(scored, row => row.modelCalls),
    modelStepMs: median(numeric(scored.flatMap(row => row.modelMs ?? []))),
    reactionMs: median(reacted), reactions: reacted.length,
    missed: scored.reduce((sum, row) => sum + row.missed, 0),
    expired: scored.reduce((sum, row) => sum + row.expired, 0),
    cpuMs: m(scored, row => row.resources?.cpuMs),
    ramMiB: m(scored, row => row.resources?.peakBytes / 2 ** 20),
  };
}

export function pairedAgainstBaseline(rows) {
  const scored = rows.filter(row => typeof row.success === 'boolean');
  const id = row => JSON.stringify([row.model, row.task, row.seed]);
  const baseline = new Map(scored.filter(row => row.arm === 'A').map(row => [id(row), row]));
  return ['development', 'held-out'].flatMap(split => inventory.arms.filter(arm => arm !== 'A').map(arm => {
    const pairs = scored.filter(row => row.split === split && row.arm === arm && baseline.has(id(row)))
      .map(row => [row, baseline.get(id(row))]);
    return {
      split, arm, pairs: pairs.length,
      wins: pairs.filter(([trial, reference]) => trial.success && !reference.success).length,
      losses: pairs.filter(([trial, reference]) => reference.success && !trial.success).length,
    };
  }));
}

export function summarize(rows) {
  const alternates = [...new Set(rows.map(row => row.model).filter(model => model === solDefault || model.startsWith('scripted-')))];
  const groups = ['development', 'held-out'].flatMap(split => [...inventory.models, ...alternates].flatMap(model =>
    inventory.arms.map(arm => group(rows, model, arm, split, (inventory.targetTasks / 2) * inventory.seeds.length))));
  const errors = new Map();
  for (const row of rows) {
    if (row.infrastructureError) {
      const category = /(?:Unable to find image|No such image)/.test(row.infrastructureError) ? 'B3 image unavailable' :
        row.infrastructureError.startsWith('SIGTERM') ? 'Model timed out' : row.infrastructureError.split('\n')[0];
      errors.set(category, 1 + (errors.get(category) ?? 0));
    }
  }
  return { groups, paired: pairedAgainstBaseline(rows), errors: Object.fromEntries(errors) };
}

export function markdown(groups, split) {
  const header = '| Model | Arm | Pass / scored | Scored / planned | Infra | Wall s | Calls | Reaction ms (n) | Missed / expired | CPU ms | RAM MiB |';
  const bar = '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';
  return [header, bar, ...groups.filter(row => row.split === split).map(row => {
    const { model, arm, passes, scored, expected, infrastructure, wallSeconds, modelCalls, reactionMs, reactions,
      missed, expired, cpuMs, ramMiB } = row;
    return '| ' + [model, arm, scored ? passes + '/' + scored : 'n/a', scored + '/' + expected,
      infrastructure, n(wallSeconds, 2), n(modelCalls, 1), n(reactionMs) + ' (' + reactions + ')',
      scored ? missed + '/' + expired : 'n/a', n(cpuMs), n(ramMiB)].join(' | ') + ' |';
  })].join('\n');
}

if (process.argv[1] && new URL('file://' + process.argv[1]).href === import.meta.url) {
  const dirs = process.argv.slice(2);
  if (!dirs.length) throw Error('Pass one or more run directories.');
  const collected = await readTrials(dirs);
  const report = summarize(collected.rows);
  if (process.env.MOTION_SUMMARY_JSON === '1') console.log(JSON.stringify({ ...report, commit: collected.commit }, null, 2));
  else for (const split of ['development', 'held-out']) console.log('## ' + split + '\n\n' + markdown(report.groups, split) + '\n');
}
