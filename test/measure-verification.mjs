import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { planStore } from '../server/plan-store.mjs';
import { verificationQueue } from '../server/verification.mjs';
import { compatible, validateBinding } from '../src/bind.mjs';
import { bindingRequest, local, verifyWithOpus } from '../src/model.mjs';
import { clock, measured } from '../src/timing.mjs';

const endpoint = process.argv[2];
const output = process.argv[3] ?? 'research/evidence/f7/verification.json';
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const data = await read('fixtures/profile.json');
const labels = (await read('research/evidence/f4/binding-labels.json')).map((field, i) => ({ ...field, id: i + 1, choices: [] }));
const batches = [...Map.groupBy(labels, field => field.source)];
const directory = await mkdtemp(join(tmpdir(), 'fc-frozen-'));
const db = new DatabaseSync(join(directory, 'plans.sqlite'));
const store = planStore(db, {
  get: (sql, ...args) => db.prepare(sql).get(...args),
  all: (sql, ...args) => db.prepare(sql).all(...args),
  run: (sql, ...args) => db.prepare(sql).run(...args),
  atomic(operation) {
    db.exec('BEGIN IMMEDIATE');
    try { operation(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
});
const modelRuns = new Map();
const queue = verificationQueue(store, verifyWithOpus);
const server = createServer(async (req, res) => {
  try {
    const [, mode, index] = req.url.split('/');
    const [scope, fields] = batches[index];
    if (mode === 'replay') return res.end(JSON.stringify(store.latestPlan(scope)));
    const request = bindingRequest(fields, data, compatible);
    const result = await measured(() => local(request.input, endpoint, request.schema));
    const at = new Date().toISOString();
    const answers = fields.map(field => ({
      question: field.question, answer: validateBinding(field, result.value?.bindings[field.id], data),
      state: 'fast', since: at,
    }));
    const section = { id: scope, name: 'screening', hash: scope, status: 'ready', fields: answers };
    const job = mode === 'verify' ? { ...request, promptVersion: 2, targets: fields.map(({ id, kind, question, required }, index) =>
      ({ section: scope, index, id, kind, question, required })) } : undefined;
    store.commitPlan({ scope: mode === 'verify' ? scope : 'control:' + scope, host: 'fixture.invalid',
      fingerprint: scope, sections: [section], job, runId: scope, at });
    modelRuns.set(mode + '/' + index, result);
    if (job) res.once('finish', () => queue.schedule(scope));
    res.end(JSON.stringify(answers));
  } catch (error) {
    res.writeHead(500);
    res.end(String(error));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const rows = [];
const score = (fields, answers) => fields.map((field, i) => {
  const { answer, state, verification } = answers[i];
  const key = answer === 'skip' || answer?.['needs-answer'] ? 'needs-answer' : answer;
  return { id: field.id, expected: field.label, answer: key, state, verification, correct: key === field.label };
});
async function visit(mode, index) {
  const elapsed = clock();
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/' + mode + '/' + index);
  if (!response.ok) throw Error(await response.text());
  return { response: await response.json(), wall: elapsed(), model: modelRuns.get(mode + '/' + index) };
}
try {
  for (const [i, [source, fields]] of batches.entries()) {
    const visits = {};
    for (const mode of i % 2 ? ['verify', 'control'] : ['control', 'verify']) {
      visits[mode] = await visit(mode, i);
      if (mode === 'verify') await queue.idle();
    }
    const replay = await visit('replay', i);
    const { sections, check } = replay.response;
    const row = { source, baseline: visits.control.wall, baselineModel: visits.control.model.timing,
      cold: visits.verify.wall, coldModel: visits.verify.model.timing, replay: replay.wall, check,
      coldResults: score(fields, visits.verify.response), replayResults: score(fields, sections[0].fields) };
    rows.push(row);
    await writeFile(output, JSON.stringify(rows, null, 2) + '\n');
    console.log(i + 1, source, row.coldResults.filter(field => field.correct).length,
      row.replayResults.filter(field => field.correct).length, '/', fields.length, check?.error ?? '');
  }
} finally {
  await new Promise(resolve => server.close(resolve));
  await queue.idle();
  db.close();
  await rm(directory, { recursive: true, force: true });
}
