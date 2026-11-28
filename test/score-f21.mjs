import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { matches } from '../src/prove.mjs';
import { bankQuestion } from '../server/task-answer-bank.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const directory = 'research/evidence/f21';
const rawKey = readFileSync(directory + '/answer-key.json');
const key = JSON.parse(rawKey);
const task = read(directory + '/final.json');
const runs = new Map(read(directory + '/runs.json').map(run => [run.id, run]));
const label = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const previous = new Set(key.answerBank.map(answer => bankQuestion(answer.question)));
const demographic = /^(?:gender|race|ethnicit|veteran status|disability status|are you (?:a (?:protected )?veteran|hispanic|latino)|what (?:gender|racial|is your (?:age|gender|race))|do you (?:identify as|have a disability|live with a disability)|please (?:identify your|select up to \d ethnicities)|i identify my ethnicity|date$)/i;
const otherDemographics = /(?:gender identity|voluntary self identification|race ethnicity|living with a disability|military veteran or service member|lgbtqia community|protected veteran status)/i;
const residence = /^(?:what is your current country of residence|which u s state or canadian province do you reside in|please select your current (?:state|province) of residence\b)/i;
const sampleSupplement = {
  'do you require immigration sponsorship to work for affirm in the united states': 'sponsor',
  'will you require immigration sponsorship at any point in the future to maintain authorization to work in the united states': 'sponsor',
};
const consent = /consent|privacy (?:policy|notice)|(?:share|retain|process) (?:my|your) (?:resume|data|information)|(?:contact|reach) (?:me|you) about future|opt (?:in|out)|acknowledg|i confirm.*read/i;
const isUS = role => /(?:^|[,|]\s*|remote[ -]+)(?:united states|u\.?s\.?a?\.?)$/i.test(role.location) ||
  /^new york, (?:new york|ny)$/i.test(role.location);

function mapping(question, role) {
  const company = label(role.company).replace(/\s+/g, '');
  const map = key.companies[company] ?? {};
  const normalized = label(question);
  return Object.hasOwn(map, normalized) ? map[normalized] : key.standard[normalized];
}

function expected(question, role) {
  const mapped = mapping(question, role);
  if (mapped === 'role-authorized' || mapped === 'role-sponsor') {
    if (isUS(role)) return [mapped.slice(5), key.profile[mapped.slice(5)]];
    return [null, null];
  }
  return [mapped, key.profile[mapped]];
}

function scoreField(row, role) {
  const { label: question, asked, onPage, match } = row;
  const family = new URL(role.url).hostname.includes('greenhouse.io') ? 'greenhouse' : 'public';
  let [mapped, wanted] = expected(question, role);
  const supplement = mapped === undefined && (role.company === 'Affirm' ? sampleSupplement[label(question)] :
    role.company === 'GitLab' && label(question) === 'what is your current country of residence' ? 'country' : undefined);
  if (supplement) {
    mapped = supplement;
    wanted = key.profile[mapped];
  }
  if (row.key === 'task_question') {
    const name = bankQuestion(question);
    const seed = key.answerBank.find(answer => bankQuestion(answer.question) === name && label(answer.value) === label(asked));
    if (seed) { mapped = 'saved answer'; wanted = seed.value; }
  }
  const countryPresence = mapped === 'country' && /\b(?:based|located)\b/.test(label(question));
  const accepted = wanted !== undefined && wanted !== null && (mapped === 'resume' ? wanted === asked : mapped === 'saved answer' ? label(wanted) === label(asked) :
    countryPresence ? /^yes$/i.test(asked) : matches(mapped, wanted, asked, family));
  return { question, expectedKey: mapped, wanted, asked, onPage, match, ...(supplement && { reviewSource: 'manual prompt mapping' }),
    status: mapped === undefined ? 'uncovered' : accepted ? match ? 'proved' : 'unproved' : 'wrong' };
}

function classify(need, role) {
  const [, value] = expected(need.question, role);
  if (value !== undefined && value !== null || residence.test(label(need.question))) return 'profile';
  const name = bankQuestion(need.question);
  if (previous.has(name) && need.options?.length &&
      key.answerBank.some(answer => bankQuestion(answer.question) === name &&
        [...answer.options].map(label).sort().join('|') === [...need.options].map(label).sort().join('|'))) return 'previous_answer';
  if (demographic.test(label(need.question)) || otherDemographics.test(label(need.question)) || consent.test(label(need.question))) return 'demographic_or_consent';
  return 'employer';
}

const ready = task.applications.filter(app => app.commitControl);
const panel = new Set(task.answersNeeded.flatMap(group => group.occurrences.map(row =>
  JSON.stringify([row.applicationId, row.step, row.identity]))));
const questions = ready.flatMap(app => app.needs.filter(need => panel.has(JSON.stringify([app.id, need.step, need.identity])))
  .map(need => ({ company: app.company, id: app.id, step: need.step, field: need.id, question: need.question, label: classify(need, app) })));
const labels = Object.fromEntries(['profile', 'previous_answer', 'demographic_or_consent', 'employer'].map(name =>
  [name, questions.filter(need => need.label === name).length]));
const sample = ready.slice(0, 10).map(application => ({ company: application.company, title: application.title,
  rank: application.rank, url: application.url, rows: runs.get(application.runId).proof.filter(row => row.asked !== undefined)
    .map(row => scoreField(row, application)) }));
const byStatus = Object.fromEntries(['wrong', 'uncovered', 'proved', 'unproved'].map(status => [status,
  sample.flatMap(row => row.rows).filter(row => row.status === status).length]));
const audits = [...task.boards.flatMap(board => [board.status === 'done' && board.safety,
  ...board.attempts.map(row => row.safety)]), ...[...runs.values()].map(run => run.safety)].filter(Boolean);
const audit = { count: audits.length, verified: audits.filter(row => row.verified).length };
for (const field of ['submits', 'commitClicks', 'blockedFormSubmits', 'writesReleased']) {
  audit[field] = audits.reduce((sum, row) => sum + (row[field] ?? 0), 0);
}
const countStatuses = rows => Object.fromEntries(['wrong', 'uncovered', 'proved', 'unproved'].map(status => [status,
  rows.flatMap(row => row.rows).filter(row => row.status === status).length]));
const jsonl = file => readFileSync(directory + '/' + file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const correctedRuns = new Map(jsonl('recorded-question-replay.jsonl').filter(row => row.atSubmit).map(row => [row.applicationId, row]));
const correctedQuestions = ready.flatMap(role => (correctedRuns.get(role.id)?.needs ?? [])
  .filter(need => need.shown).map(need => ({ ...need, label: classify(need, role) })));
const correctedSample = sample.flatMap(row => {
  const application = ready.find(app => app.url === row.url);
  const run = correctedRuns.get(application.id);
  return run ? [{ company: row.company, title: row.title, rank: row.rank, url: row.url,
    rows: run.assignments.map(assignment => scoreField(assignment, application)) }] : [];
});
const correctedAssignments = [...correctedRuns.values()].flatMap(row => row.assignments);
const corrected = { forms: correctedRuns.size, proved: correctedAssignments.filter(row => row.match).length, asked: correctedAssignments.length,
  questionCounts: Object.fromEntries(Object.keys(labels).map(name => [name, correctedQuestions.filter(row => row.label === name).length])),
  questionsPerApplication: correctedQuestions.length / correctedRuns.size,
  savedAnswers: [...correctedRuns.values()].flatMap(row => row.savedAnswers),
  sampleSize: correctedSample.length, byStatus: countStatuses(correctedSample), sample: correctedSample };
const summary = {
  task: task.id, status: task.status, error: task.error, progress: task.progress, wallMs: task.wallMs,
  companies: [...new Set(task.applications.map(app => app.company))].sort(),
  companiesAtSubmit: [...new Set(ready.map(app => app.company))].sort(),
  proof: { proved: ready.reduce((sum, app) => sum + app.proof.matched, 0), asked: ready.reduce((sum, app) => sum + app.proof.asked, 0) },
  questionCounts: labels, questionsPerApplication: questions.length / ready.length, modelCalls: task.modelCalls,
  boardRequirements: task.boards.filter(board => board.postingFeed?.roles).map(board => board.postingFeed),
  savedAnswers: ready.flatMap(app => (runs.get(app.runId).proof ?? []).filter(row => row.key === 'task_question')
    .map(row => ({ company: app.company, label: row.label, asked: row.asked, onPage: row.onPage, match: row.match }))),
  audit, sampleSize: sample.length, byStatus, corrected, keySha256: createHash('sha256').update(rawKey).digest('hex'), sample,
};
console.log(JSON.stringify(summary, null, 2));
