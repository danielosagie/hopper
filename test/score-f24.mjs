import { hopperEnv } from '../src/env.mjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bankQuestion } from '../server/task-answer-bank.mjs';
import { classifyQuestions, clusterQuestions, questionBatches } from '../server/task-clusters.mjs';
import { groupQuestions } from '../server/task-questions.mjs';
import { startLocal } from '../src/model.mjs';
import { matches } from '../src/prove.mjs';

const directory = process.argv[2] ?? 'research/evidence/f24';
const read = name => JSON.parse(readFileSync(join(directory, name + '.json'), 'utf8'));
const save = (name, data) => writeFileSync(join(directory, name + '.json'), JSON.stringify(data, null, 2) + '\n');
const rows = name => readFileSync(join(directory, name + '.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const label = text => String(text ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const questionKey = read('question-key');
const patterns = Object.entries(questionKey.patterns).map(([id, pattern]) => [id, new RegExp(pattern)]);
const intent = question => patterns.find(([, pattern]) => pattern.test(label(question)))?.[0];
const ratio = (count, total) => total ? count / total : null;
const count = (data, select) => data.filter(select).length;
const median = values => values.length ? values[Math.floor(values.length / 2)] : null;

function assess(clusters, expectedIntent = intent) {
  const reviews = clusters.map(cluster => {
    const labels = cluster.variants.map(row => expectedIntent(row.question));
    const sameIntent = Boolean(labels[0]) && labels.every(id => id === labels[0]);
    const answer = sameIntent ? questionKey.facts[labels[0]] : undefined;
    const fits = Boolean(answer) && cluster.variants.every(variant => !variant.options || variant.options.includes(answer));
    return { id: cluster.id, question: cluster.question, labels, status: fits ? 'fits' :
      labels.every(id => id === undefined) ? 'uncovered' : sameIntent ? 'choice_conflict' : 'scope_conflict',
      offered: cluster.compatible, answer, variants: cluster.variants };
  });
  return {
    clusters: reviews.length,
    offered: count(reviews, row => row.offered),
    fits: count(reviews, row => row.status === 'fits'),
    uncovered: count(reviews, row => row.status === 'uncovered'),
    reviews,
  };
}

if (process.argv.includes('--fixtures')) {
  const fixtures = questionKey.fixtures.map(([company, question, kind, options, topic], index) => ({ id: company + ':' + index,
    company, title: 'Software Engineer', topic, needs: [{ question, kind, type: kind === 'choice' ? 'radio' : 'text',
      options: options ?? undefined, identity: String(index), step: 1 }] }));
  const expected = new Map(fixtures.map(fixture => [fixture.needs[0].question, fixture.topic]));
  const exact = groupQuestions(fixtures);
  const batches = questionBatches(exact);
  const previous = [];
  const scratch = hopperEnv('HOPPER_F24_SCORE_SCRATCH') ?? '/tmp/fc-f24-fixture-score';
  mkdirSync(scratch, { recursive: true });
  const model = await startLocal({ logPath: join(scratch, 'model.log') });
  try {
    if (model.timing.error) throw Error(model.timing.error);
    for (const batch of batches) previous.push({ labels: await classifyQuestions(batch, model.ask) });
    const result = clusterQuestions(exact, previous.flatMap(batch => batch.labels));
    save('fixture-review', { modelCalls: batches.length, questions: fixtures.length, employers: new Set(fixtures.map(row => row.company)).size,
      before: exact.length, after: result.groups.length, ...assess(result.candidates, question => expected.get(question)) });
  } finally { await model.stop(); }
  process.exit(0);
}

const answerRaw = readFileSync(join(directory, 'answer-key.json'));
const key = JSON.parse(answerRaw);
const answerPatterns = key.promptPatterns.map(([pattern, name]) => [new RegExp(pattern), name]);
const starts = rows('start-gate');
const task = read('final');
const initial = read('initial');
const runs = new Map(read('runs').map(run => [run.id, run]));
const answers = Object.values(read('typed-answers'));
const proofReplay = existsSync(join(directory, 'proof-replay-key.json')) ? read('proof-replay-key').applications : [];
const audited = task.applications.filter(app => app.commitControl);
const profile = key.profile;
const demographic = /^(?:gender|race|ethnicit|veteran status|disability status|are you (?:a (?:protected )?veteran|hispanic|latino)|what (?:gender|racial|is your (?:age|gender|race))|do you (?:identify as|have a disability|live with a disability)|please (?:identify your|select up to \d ethnicities)|i identify my ethnicity|date$)|(?:gender identity|voluntary self identification|race ethnicity|living with a disability|military veteran or service member|lgbtqia community|protected veteran status)/i;
const consent = /consent|privacy (?:policy|notice)|(?:share|retain|process) (?:my|your) (?:resume|data|information)|(?:contact|reach) (?:me|you) about future|opt (?:in|out)|acknowledg|i confirm.*read/i;
const residence = /^(?:what is your current country of residence|which u s state or canadian province do you reside in|please select your current (?:state|province) of residence\b)/i;
const isUS = role => {
  const places = role.location?.split(/\s*(?:\/|;|\|)\s*/u) ?? [];
  return Boolean(places.length && places.every(value => /(?:^|[,]\s*|remote[ -]+)(?:united states|u\.?s\.?a?\.?)$|,\s*(?:NY|CA|MA|WA|IL|CO|TX|GA|VA|DC|NJ|PA|UT|MD|NC|FL|MI|AZ|NYC)$/i.test(value.trim()) ||
    /^(?:new york|san francisco|los angeles|boston|seattle|chicago|austin)(?:,\s*(?:new york|california|massachusetts|washington|illinois|texas))?$/i.test(value.trim())));
};

function expected(question, app) {
  const company = key.companies[label(app.company).replace(/\s+/g, '')] ?? {};
  const wording = label(question);
  const field = Object.hasOwn(company, wording) ? company[wording] : Object.hasOwn(key.standard, wording) ? key.standard[wording] :
    answerPatterns.find(([pattern]) => pattern.test(wording))?.[1];
  if (field === 'role-authorized' || field === 'role-sponsor') {
    const property = field.slice(5);
    return isUS(app) ? [property, profile[property]] : [null, null];
  }
  return [field, profile[field]];
}

function rateField(row, app) {
  let [field, wanted] = expected(row.label, app);
  const replay = proofReplay.find(item => item.applicationId === app.id && item.question === row.label && row.key === item.key);
  if (replay) [field, wanted] = [replay.key, replay.value];
  if (row.key === 'task_question') {
    const supplied = answers.find(answer => answer.occurrences.some(occurrence =>
      occurrence.applicationId === app.id && occurrence.step === row.step && occurrence.question === row.label));
    const saved = key.answerBank.find(answer => bankQuestion(answer.question) === bankQuestion(row.label) && label(answer.value) === label(row.asked));
    if (supplied) [field, wanted] = ['shared answer', supplied.value];
    else if (saved) [field, wanted] = ['saved answer', saved.value];
  }
  const countryChoice = field === 'country' && /\b(?:based|located)\b/.test(label(row.label));
  const family = app.source.includes('greenhouse.io') ? 'greenhouse' : 'lever';
  const same = wanted !== undefined && wanted !== null && (field === 'resume' ? wanted === row.asked :
    countryChoice ? /^yes$/i.test(row.asked) : ['shared answer', 'saved answer'].includes(field) ? label(wanted) === label(row.asked) :
    matches(field, wanted, row.asked, family));
  return { question: row.label, expectedKey: field, wanted, asked: row.asked, onPage: row.onPage,
    status: field === undefined ? 'uncovered' : same ? row.match ? 'proved' : 'unproved' : 'wrong' };
}

function countsFor(pass) {
  const ready = pass.applications.filter(app => app.commitControl);
  const byApp = new Map(ready.map(app => [app.id, app]));
  const exact = groupQuestions(ready);
  const panel = pass.answersNeeded.filter(group => group.occurrences.some(row => byApp.has(row.applicationId)));
  const occurrences = panel.flatMap(group => group.occurrences.filter(row => byApp.has(row.applicationId)));
  const classifications = { profile: 0, previous_answer: 0, demographic_or_consent: 0, employer: 0 };
  for (const row of occurrences) {
    const [, value] = expected(row.question, byApp.get(row.applicationId));
    if (value != null || residence.test(label(row.question))) classifications.profile++;
    else if (key.answerBank.some(answer => bankQuestion(answer.question) === bankQuestion(row.question) &&
      row.options?.length && answer.options.map(label).sort().join('|') === row.options.map(label).sort().join('|'))) classifications.previous_answer++;
    else if (demographic.test(label(row.question)) || consent.test(label(row.question))) classifications.demographic_or_consent++;
    else classifications.employer++;
  }
  return { forms: ready.length, exactGroups: exact.length, panelGroups: panel.length, occurrences: occurrences.length,
    perApplication: ratio(occurrences.length, ready.length), groupsPerApplication: ratio(panel.length, ready.length),
    employerPerApplication: ratio(classifications.employer, ready.length), classifications,
    clustering: assess(pass.questionClustering?.candidates ?? []) };
}

const sample = audited.slice(0, 10).map(app => ({
  rank: app.rank, company: app.company, applicationId: app.id, title: app.title,
  fields: runs.get(app.runId).proof.filter(row => row.asked !== undefined).map(row => rateField(row, app)),
}));
const fields = sample.flatMap(app => app.fields);
const auditedRuns = [...task.boards.flatMap(board => [board.safety, ...board.attempts.map(row => row.safety)]),
  ...[...runs.values()].map(run => run.safety)].filter(Boolean);
const audit = { count: auditedRuns.length, verified: count(auditedRuns, row => row.verified) };
for (const field of ['submits', 'commitClicks', 'blockedFormSubmits', 'writesReleased']) {
  audit[field] = auditedRuns.reduce((sum, row) => sum + (row[field] ?? 0), 0);
}
const winningRuns = audited.map(app => runs.get(app.runId));
const misses = winningRuns.flatMap(run => run.proof.filter(row => row.asked !== undefined && !row.match));
const appTimes = [...runs.values()].filter(run => run.stop && run.timings?.total)
  .map(run => run.timings.total.ms).sort((a, b) => a - b);
const reservations = rows('load-budget');
save('summary', {
  task: task.id, status: task.status, progress: task.progress, error: task.error, wallMs: task.wallMs,
  companies: [...new Set(task.applications.map(app => app.company))], companiesAtSubmit: [...new Set(audited.map(app => app.company))],
  proof: { asked: audited.reduce((sum, app) => sum + app.proof.asked, 0), proved: audited.reduce((sum, app) => sum + app.proof.matched, 0),
    missed: Object.fromEntries([...Map.groupBy(misses, row => row.reason ?? row.label)].map(([name, group]) => [name, group.length])) },
  sample: { applications: sample.length, assignments: fields.length, byStatus: Object.fromEntries(['wrong', 'uncovered', 'proved', 'unproved']
    .map(status => [status, count(fields, row => row.status === status)])), review: sample },
  beforeRefill: countsFor(initial), final: countsFor(task), midRunModelCalls: initial.modelCalls, modelCalls: task.modelCalls,
  clusterCalls: task.questionClustering?.batches?.reduce((sum, batch) => sum + batch.attempts.length, 0) ?? 0,
  passes: task.passes, wallBudget: initial.limits.wallMs, measuredApplicationTime: {
    samples: appTimes.length, medianMs: median(appTimes), p90Ms: appTimes[Math.ceil(appTimes.length * 0.9) - 1],
  }, starts, loads: { count: reservations.length, max: Math.max(...reservations.map(row => row.load)) },
  audit, reviewKeySha256: createHash('sha256').update(answerRaw).digest('hex'),
});
