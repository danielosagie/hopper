import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matches } from '../src/prove.mjs';

const directory = process.argv[2] ?? 'research/evidence/f20';
const read = name => JSON.parse(readFileSync(join(directory, name)));
const initial = read('initial.json');
const final = read('final.json');
const runs = new Map(read('runs.json').map(run => [run.id, run]));
const typed = Object.values(read('typed-answers.json'));
const rawKey = readFileSync('research/evidence/f20/answer-key.json');
const key = JSON.parse(rawKey);
const label = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const companies = { 'figma inc': 'figma', 'graphic labs': 'grafanalabs', 'grafana labs': 'grafanalabs',
  'palantir technologies': 'palantir', 'scale ai': 'scaleai' };

function score(application) {
  const run = runs.get(application.runId);
  const company = companies[label(application.company)] ?? label(application.company);
  const reviewed = key.companies[company] ?? {};
  const rows = run.proof.filter(row => row.asked !== undefined).map(row => {
    const question = label(row.label);
    const mapped = Object.hasOwn(reviewed, question) ? reviewed[question] : key.standard[question];
    const wanted = mapped && key.profile[mapped];
    const family = new URL(run.url).hostname.includes('greenhouse.io') ? 'greenhouse' : 'public';
    const asked = wanted !== undefined && wanted !== null && (
      mapped === 'resume' ? wanted === row.asked :
      mapped === 'country' && /\b(?:based|located)\b/.test(question) ? row.asked === 'Yes' :
      matches(mapped, wanted, row.asked, family));
    const status = mapped === undefined ? 'uncovered' : !asked ? 'wrong assignment' :
      row.match ? 'proved' : 'unproved';
    return { label: row.label, expectedKey: mapped, key: row.key, asked: row.asked,
      onPage: row.onPage, match: row.match, status };
  });
  return { rank: application.rank, company: application.company, title: application.title, url: application.url, runId: run.id, rows };
}

function metrics(task) {
  const ready = task.applications.filter(app => app.commitControl);
  const sum = projection => ready.reduce((count, app) => count + projection(app), 0);
  return { ...task.progress, wallMs: task.wallMs, passes: task.passes, modelCalls: task.modelCalls,
    asked: sum(app => app.proof.asked), proved: sum(app => app.proof.matched),
    needs: sum(app => app.needs.length), questionGroups: task.answersNeeded.length,
    answerableOccurrences: task.answersNeeded.reduce((count, group) => count + group.occurrences.length, 0),
    screenshots: ready.filter(app => app.screenshot).length };
}

const sample = initial.applications.filter(app => app.commitControl).slice(0, 10).map(score);
const review = sample.flatMap(app => app.rows.map(row => ({ rank: app.rank, company: app.company, ...row })));
const byStatus = Object.fromEntries(['wrong assignment', 'uncovered', 'proved', 'unproved'].map(status => [
  status, review.filter(row => row.status === status).length,
]));
const checks = typed.map(group => {
  const results = group.occurrences.map(occurrence => {
    const app = final.applications.find(app => app.id === occurrence.applicationId);
    const row = runs.get(app.runId)?.proof?.find(row => row.key === 'task_question' &&
      row.step === occurrence.step && row.label === occurrence.question && row.asked === group.value);
    return { rank: app.rank, company: app.company, onPage: row?.onPage, match: row?.match === true };
  });
  return { question: group.question, value: group.value, occurrences: results.length,
    proved: results.filter(row => row.match).length, results };
});
const audits = [
  ...initial.boards.flatMap(board => [
    ...(board.safety && board.status === 'done' ? [board.safety] : []),
    ...board.attempts.map(attempt => attempt.safety).filter(Boolean),
  ]),
  ...[...runs.values()].map(run => run.safety).filter(Boolean),
];
const safety = { audits: audits.length, verified: audits.filter(audit => audit.verified).length,
  outboundDocuments: audits.reduce((count, audit) => count + audit.documents.filter(doc => !doc.replay).length, 0),
  replayDocuments: audits.reduce((count, audit) => count + audit.documents.filter(doc => doc.replay).length, 0) };
for (const name of ['submits', 'commitClicks', 'blockedFormSubmits', 'writesReleased']) {
  safety[name] = audits.reduce((count, audit) => count + audit[name], 0);
}
console.log(JSON.stringify({
  taskId: initial.id, initial: metrics(initial), final: metrics(final), safety, answers: checks,
  keySha256: createHash('sha256').update(rawKey).digest('hex'), sampleSize: sample.length, byStatus, sample,
}, null, 2));
