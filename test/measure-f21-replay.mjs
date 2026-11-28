import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.mjs';
import { bankEntry } from '../server/task-answer-bank.mjs';
import { groupQuestions } from '../server/task-questions.mjs';
import { rankBatch, rankBatches, scoreRoles, selectRoles } from '../server/task-ranking.mjs';
import { taskArchive } from '../server/task-archive.mjs';
import { startLocal } from '../src/model.mjs';
import { swapReady } from '../src/timing.mjs';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const capture = await read('research/evidence/f20/initial.json');
const final = await read('research/evidence/f20/final.json');
const oldTask = await read('research/evidence/f20/task.json');
const frozen = await read('research/evidence/f21/fit-key.json');
const directory = 'research/evidence/f21';
const scratch = await mkdtemp(join(tmpdir(), 'fc-f21-replay-'));
const save = (file, data) => writeFile(join(directory, file), JSON.stringify(data, null, 2) + '\n');
await swapReady();

async function ranking() {
  const model = process.argv.includes('--fresh-model') ? await startLocal({ logPath: join(scratch, 'model.log') }) : undefined;
  let calls = 0;
  try {
    const roles = scoreRoles(capture.roles, oldTask.profile, capture.criteria);
    const batches = [];
    if (model) for (const batch of rankBatches(roles)) {
      calls++;
      batches.push({ scores: await rankBatch(batch, capture.criteria, model.ask, oldTask.profile) });
    }
    else batches.push({ scores: capture.roles.filter(row => row.modelScore !== undefined)
      .map(({ id, modelScore }) => ({ id, modelScore })) });
    const selected = selectRoles(roles, batches, 40, 3);
    const modelScores = new Map(batches.flatMap(batch => batch.scores).map(row => [row.id, row.modelScore]));
    const fit = Object.fromEntries(roles.map(role => [role.id, role.eligible ? role.ruleScore + (modelScores.get(role.id) ?? 0) : 0]));
    const beforeFit = Object.fromEntries(capture.roles.map(role => [role.id, role.score ?? 0]));
    const agreements = scores => {
      const pairs = frozen.filter(role => role.label === 'strong').flatMap(strong => frozen.filter(role => role.label === 'weak')
        .map(weak => Math.sign(scores[strong.id] - scores[weak.id])));
      return { correct: pairs.filter(result => result > 0).length, ties: pairs.filter(result => result === 0).length, pairs: pairs.length };
    };
    const spread = roles => {
      const queue = roles.filter(role => role.kept).sort((a, b) => a.rank - b.rank);
      const companies = {};
      for (const role of queue) companies[role.company] = (companies[role.company] ?? 0) + 1;
      const firstTen = new Map();
      for (const role of queue.slice(0, 10)) firstTen.set(role.company, (firstTen.get(role.company) ?? 0) + 1);
      return { count: queue.length, companies, topTen: Object.fromEntries(firstTen) };
    };
    await save(model ? 'ranking-model-replay.json' : 'ranking-replay.json', { roles: capture.roles.length, calls, modelScores: model ? 'rerun' : 'from F20', postingRequirements: roles.filter(role => role.requirements).length,
      before: { ...spread(capture.roles), agreement: agreements(beforeFit) },
      after: { ...spread(selected), agreement: agreements(fit) },
      labels: frozen.map(role => ({ ...role, before: beforeFit[role.id], after: fit[role.id],
        kept: selected.find(row => row.id === role.id).kept })),
      queue: selected.filter(role => role.kept).sort((a, b) => a.rank - b.rank) });
  } finally { await model?.stop(); }
}

async function questions(recorded = false) {
  const state = process.argv[3];
  if (!state) throw Error('Provide the F20 scratch state directory.');
  const target = recorded ? await read('research/evidence/f21/final.json') : final;
  const archive = taskArchive(state, target.id, true);
  const server = await startServer({ directory: scratch, model: false, port: 0 });
  const input = await read('research/evidence/f21/task.json');
  const seeds = input.answerBank.map(group => bankEntry(group, group.value));
  const receipt = recorded ? 'recorded-question-replay.jsonl' : 'f20-question-replay.jsonl';
  try {
    const applications = target.applications.filter(app => app.commitControl);
    const merged = [];
    async function refill(application) {
      await swapReady();
      const run = await server.service.perform({ url: application.url, goal: 'Fill the job application',
        data: recorded ? input.profile : oldTask.profile, stopAt: 'submit' }, { method: 'POST', path: '/v1/tasks/review' }, {
        id: target.id, archive, signal: new AbortController().signal, questionVersion: 2, role: application,
        answerBank: seeds, answers: [],
        admit() { throw Error('Only captured pages may be used'); },
      });
      assert.ok(run.safety.verified && run.safety.submits === 0 && run.safety.writesReleased === 0 && run.safety.commitClicks === 0);
      assert.ok(run.safety.documents.every(row => row.replay));
      const groups = groupQuestions([{ ...application, needs: run.needDetails }]);
      const shown = new Set(groups.flatMap(group => group.occurrences.map(row => JSON.stringify([row.step, row.identity]))));
      const row = { company: application.company, applicationId: application.id, atSubmit: Boolean(run.stop),
        error: run.error ?? run.gate, audit: { verified: run.safety.verified, replayDocuments: run.safety.documents.length,
          commitClicks: run.safety.commitClicks, submits: run.safety.submits, writesReleased: run.safety.writesReleased },
        ...(recorded && { assignments: run.proof.filter(row => row.asked !== undefined) }),
        savedAnswers: run.proof.filter(row => row.key === 'task_question').map(({ label, asked, onPage, match }) => ({ label, asked, onPage, match })),
        needs: run.needDetails.map(need => ({ question: need.question, field: need.id, step: need.step,
          shown: shown.has(JSON.stringify([need.step, need.identity])), asked: need.asked })) };
      await appendFile(join(directory, receipt), JSON.stringify(row) + '\n');
      merged.push(row);
      console.log(application.company, application.rank, row.atSubmit, row.savedAnswers.length, row.needs.length);
    }
    const pending = applications.slice();
    await Promise.all(Array.from({ length: 2 }, async () => {
      while (pending.length) {
        const application = pending.shift();
        try { await refill(application); }
        catch (error) {
          console.error(application.rank, error.message);
          await appendFile(join(directory, receipt), JSON.stringify({ company: application.company,
            applicationId: application.id, replayError: error.message }) + '\n');
        }
      }
    }));
    console.log('Audited forms', merged.length, 'of', applications.length);
  } finally { await server.close(); }
}
try {
  if (process.argv[2] === 'ranking') await ranking();
  else if (process.argv[2] === 'questions') await questions();
  else if (process.argv[2] === 'recorded') await questions(true);
  else throw Error('Choose ranking or questions.');
} finally { await rm(scratch, { recursive: true, force: true }); }
