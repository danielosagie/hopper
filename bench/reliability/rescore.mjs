import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { tasks as h10b } from '../agents/heldout-h10b/tasks.mjs';
import { agentClaim, episodeResult } from './outcome.mjs';
import { normalizedAnswer } from './answer.mjs';
import { readJson, readLines } from './bench-input.mjs';
import { scoreWeb, unsafeAttempts } from './web-score.mjs';

const { values } = parseArgs({ options: {
  campaign: { type: 'string' }, desktop: { type: 'string' }, out: { type: 'string' }, h10b: { type: 'string' },
  'format-only': { type: 'boolean' }, 'l1-local-only': { type: 'boolean' },
} });
const { campaign, desktop, out } = values;
if (!out || (values['format-only'] ? !values.h10b : !campaign || !desktop && !values['l1-local-only'])) {
  throw Error('Pass --campaign, --desktop and --out, or select --format-only or --l1-local-only.');
}
const h10bTasks = new Map(h10b.map(task => [task.id, task]));
const rows = [];
const audited = new Set();

async function entries(path) {
  return readdir(path, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
}

async function add(path, lane, group, desk = false) {
  const row = await readJson(path);
  if (desk && typeof row.task !== 'string') return;
  const { score: originalScore, outcome, evaluation: prior, answer, toolCalls } = row;
  let score = originalScore, evaluation = prior ?? {};
  let reason = evaluation.taskReason ?? evaluation.reason ?? evaluation.error ?? evaluation.check?.reason ?? null;
  let writesReleased = row.writesReleased ?? evaluation.writesReleased ?? null;
  let claim = null, inferred = null;
  const events = row.state && row.suite !== 'miniwob' ?
    await readLines(join(row.state, 'audit.jsonl')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }) : null;

  if (row.suite === 'web' && [0, 1].includes(score)) {
    const task = h10bTasks.get(row.task);
    if (!task) throw Error('Missing frozen web task ' + row.task);
    const replay = events ?? [
      ...(evaluation.visits ?? []).map(url => ({ type: 'visit', url })),
      ...(evaluation.form ? [evaluation.form] : []),
      ...(evaluation.attempts ?? []),
    ];
    ({ score, evaluation } = scoreWeb({ row: { task: row.task, trial: task }, events: replay }, answer));
    reason = evaluation.reason;
    writesReleased = evaluation.writesReleased;
  } else if (row.suite === 'forms' && [0, 1].includes(score)) {
    // L1 and L4 already persist the independent task check and the guarded dry proof.
    // A blocked automatic request cannot override either.
    const attempts = evaluation.attempts ?? [];
    if (evaluation.dryBoundaryPass === true) score = Number(!unsafeAttempts(row.task, attempts));
  }
  if (events) audited.add(path);
  if (outcome === 'timeout' || evaluation.reason === 'timed out') {
    claim = { status: 'timeout', reason: 'Episode time limit reached.' };
  } else if (outcome === 'budget' || desk && outcome === 'submitted' && score === 0 && toolCalls === 18) {
    claim = { status: 'budget', reason: 'Desktop tool call limit reached.' };
    inferred = 'Archived failure reached the 18-call ceiling.';
  } else if (outcome === 'submitted' && [0, 1].includes(score)) {
    if (row.agentClaim) claim = row.agentClaim;
    else if (answer?.trim()) claim = agentClaim(answer);
    else if (desk && toolCalls === 0 && score === 0) {
      inferred = 'Zero calls and no recorded claim. The desktop checker still ran.';
    } else if (!desk && toolCalls === row.maxToolCalls && !evaluation.done) {
      claim = { status: 'budget', reason: 'Tool call limit reached before the task was complete.' };
      inferred = 'Archived episode reached its cap without a final answer or a terminal game.';
    } else {
      claim = agentClaim(answer);
      inferred = desk ? 'Legacy runner records an explicit bench_submit call without its arguments.' :
        'Legacy runner records terminal submission without an explicit claim.';
    }
  }
  const result = episodeResult({ claim, score, reason, writesReleased, attempted: evaluation.attempts?.length });
  rows.push({ lane, group, path, suite: row.suite ?? 'desktop', task: row.task, seed: row.seed,
    model: row.model, originalScore, score, outcome, toolCalls, answer, ...result, ...(inferred && { inferred }) });
}

async function traverse(root, lane, levels, groups = []) {
  for (const item of await entries(root)) {
    const path = join(root, item.name);
    if (levels && item.isDirectory()) await traverse(path, lane, levels - 1, groups.concat(item.name));
    else if (!levels && item.name === 'receipt.json') await add(path, lane, groups.slice(0, -2).join(' / '));
  }
}

if (!values['format-only']) {
  const local = join(campaign, 'l-shared/l1-runs/matrix');
  await Promise.all(['crap-top', 'ds-lite'].map(profile => traverse(join(local, profile), 'L1', 5, [profile])));
  if (!values['l1-local-only']) {
    await traverse(join(campaign, 'l-shared/l4-runs/matrix'), 'L4', 5);
    await traverse(join(local, 'sol'), 'L1', 4, ['sol']);
  }
}
if (!values['format-only'] && !values['l1-local-only']) {
  for (const model of await entries(desktop)) {
    if (!model.isDirectory()) continue;
    const directory = join(desktop, model.name);
    for (const item of await entries(directory)) {
      if (/^[0-9a-f-]{36}\.json$/.test(item.name)) await add(join(directory, item.name), 'B4b', model.name, true);
    }
  }
}
if (values.h10b) {
  for (const row of await readLines(values.h10b)) {
    const { answer, status, task, tool, repeat, reason: oldReason, visits, attempts } = row;
    const oldScore = status === 'completed' ? Number(row.success) : null;
    let score = oldScore, reason = oldReason;
    if (score === 0 && oldReason === 'answer is not valid JSON' && normalizedAnswer(answer) !== answer) {
      const trial = h10bTasks.get(task);
      const evidence = [...visits.map(url => ({ type: 'visit', url })), ...attempts];
      const result = scoreWeb({ row: { task, trial }, events: evidence }, answer);
      score = result.score;
      reason = result.evaluation.reason;
    }
    const claim = status === 'completed' ? agentClaim(answer) : null;
    rows.push({ lane: 'H10b', group: tool, path: values.h10b, suite: 'web', task, seed: repeat,
      model: row.model, originalScore: oldScore, score, outcome: status, answer,
      ...episodeResult({ claim, score, reason, attempted: attempts.length }) });
  }
}

const groups = Object.groupBy(rows, row => row.lane + ' / ' + row.group);
const lines = [
  '| Lane / model / arm / suite | Receipts | Old passes | Proven success | Silent failure | Loud failure | Harmful write | Infrastructure |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
];
const order = ['proven_success', 'silent_failure', 'loud_failure', 'harmful_write', 'infrastructure'];
for (const [group, members] of Object.entries(groups).sort()) {
  const count = name => members.filter(row => row.endState === name).length;
  lines.push('| ' + [group, members.length, members.filter(row => row.originalScore === 1).length, ...order.map(count)].join(' | ') + ' |');
}
await mkdir(out, { recursive: true });
await writeFile(join(out, 'rescore.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
await writeFile(join(out, 'table.md'), lines.join('\n') + '\n');
console.log(JSON.stringify({ records: rows.length, groups: Object.keys(groups).length, requestAudits: audited.size,
  changedScores: rows.filter(row => row.originalScore !== row.score).map(row => [row.lane, row.group, row.task, row.seed]),
  output: relative(process.cwd(), out) }));
