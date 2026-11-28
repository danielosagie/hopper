import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyQuestions, clusterQuestions, questionBatches } from '../server/task-clusters.mjs';
import { postingDetails } from '../server/task-postings.mjs';
import { groupQuestions, taskFieldAnswers } from '../server/task-questions.mjs';
import { passBudget, pressureSlots } from '../server/task-timing.mjs';
import { createTasks } from '../server/tasks.mjs';
import { pause } from '../src/timing.mjs';
import { answerValue, bindingFields } from '../src/bind.mjs';

test('uses the public Greenhouse embed only for the posting identified by its feed', () => {
  const source = 'https://job-boards.greenhouse.io/example';
  const rows = postingDetails(source, { jobs: [
    { id: 123, title: 'A', absolute_url: 'https://example.com/jobs/123?gh_jid=123&gh_jid=123' },
    { id: 234, title: 'B', absolute_url: 'https://job-boards.greenhouse.io/example/jobs/234?gh_jid=234' },
    { id: 345, title: 'C', absolute_url: 'https://example.com/jobs/345?gh_jid=345&gh_jid=234' },
  ] });
  assert.equal(rows[0].url, source + '/jobs/123#app');
  assert.equal(rows[0].applicationUrl, 'https://job-boards.greenhouse.io/embed/job_app?for=example&token=123');
  assert.equal(rows[1].applicationUrl, undefined);
  assert.equal(rows[2].applicationUrl, undefined);
});

const question = (company, label, options) => ({
  id: company, company, title: 'Engineer',
  needs: [{ question: label, kind: 'choice', type: 'radio', identity: company, step: 1, options }],
});

test('only shared displayed options are offered for a semantic cluster', async () => {
  const a = question('Alder', 'Are you at least 18 years old?', ['Yes', 'No']);
  const b = question('Birch', 'Do you confirm that you are 18 or older?', ['Yes', 'Decline']);
  const c = question('Cedar', 'Are you 18 or older?', ['18 or older', 'Under 18']);
  const consent = question('Maple', 'Do you agree to the privacy policy?', ['Yes', 'No']);
  const groups = groupQuestions([a, b, c, consent]);
  const [batch] = questionBatches(groups);
  const labels = await classifyQuestions(batch, (prompt, schema) => {
    assert.ok(!prompt.includes('Decline'));
    assert.ok(!prompt.includes('Alder'));
    assert.ok(!prompt.includes('privacy policy'));
    return { bindings: Object.fromEntries(Object.keys(schema.properties).map(id => [id, 'adult-age'])) };
  });
  const shared = clusterQuestions(groupQuestions([a, b, consent]), labels);
  assert.deepEqual(shared.groups[0].options, ['Yes']);
  assert.deepEqual(shared.groups[0].variants.map(variant => variant.question), [a.needs[0].question, b.needs[0].question]);
  assert.deepEqual(shared.groups[0].occurrences.map(row => row.options), [['Yes', 'No'], ['Yes', 'Decline']]);
  const conflicting = clusterQuestions(groups, labels);
  assert.equal(conflicting.candidates[0].compatible, false);
  assert.equal(conflicting.groups.length, groups.length);
});

test('the same intent spans batches and rejects a conflicting qualifier', async () => {
  const a = { id: 'a', question: 'Are you willing to relocate?', format: 'choice' };
  const b = { id: 'b', question: 'Would you be open to relocating if needed?', format: 'choice' };
  const c = { id: 'c', question: 'Are you willing to relocate to our London office?', format: 'choice' };
  const prior = await classifyQuestions([a], () => ({ bindings: { q0: 'relocation' } }));
  const later = await classifyQuestions([b, c], (prompt, schema) => {
    assert.ok(prompt.includes(b.question));
    assert.ok(schema.properties.q0.enum.includes('relocation'));
    assert.ok(!schema.properties.q1.enum.includes('relocation'));
    return { bindings: { q0: 'relocation', q1: 'relocation' } };
  });
  assert.equal(later[0].cluster, prior[0].cluster);
  assert.equal(later.length, 1);
});

test('a saved clustered answer checks the variant’s current choice labels', () => {
  const variant = { question: 'Are you 18 or older?', kind: 'choice', node: { attrs: { type: 'radio' } },
    choices: [{ label: 'Yes' }, { label: 'No' }] };
  const { identity } = taskFieldAnswers([], 1, 2).questionDetails(variant, {});
  const answer = taskFieldAnswers([{ step: 1, identity, value: 'Yes', clustered: true, options: ['Yes', 'No'] }], 1, 2).explicitAnswer;
  assert.equal(answer(variant, [variant]).exactOption, true);
  const changedLabel = { ...variant, choices: [{ label: 'YES' }, { label: 'No' }] };
  assert.equal(answer(changedLabel, [changedLabel]), undefined);
});

test('a country-only location menu uses the supplied country', () => {
  const node = { type: 1, tag: 'select', visible: true, attrs: {}, children: [], frame: 1 };
  const control = { node, id: 1, kind: 'dropdown', label: 'What is your location?', group: 'Application',
    options: ['Select...', 'Australia', 'Brazil', 'Canada', 'France', 'Germany', 'India', 'Ireland', 'United Kingdom', 'United States'] };
  const data = { country: 'United States', location: 'New York, New York, United States' };
  const bound = bindingFields({ family: 'lever' }, [control], [node], data).fields[0];
  assert.equal(bound.rule, 'country');
  assert.equal(answerValue(bound, bound.rule, data), 'United States');
  const withoutCountry = bindingFields({ family: 'lever' }, [control], [node], { location: data.location }).fields[0];
  assert.equal(withoutCountry.rule, undefined);
});
test('the work budget scales by workload and the measured browser slots', () => {
  const work = { boards: 15, applications: 40, ranking: 7, clustering: 4 };
  assert.ok(passBudget(work, 3) > passBudget({ ...work, applications: 20 }, 3));
  assert.ok(passBudget(work, 1) > passBudget(work, 3));
  assert.equal(passBudget(work, 3), passBudget(work, 6));
  assert.equal(passBudget({ applications: 4000 }, 3), 45 * 60 * 1000);
  assert.equal(pressureSlots({ load1: 5.99, swap: 0.49 }, 3), 3);
  assert.equal(pressureSlots({ load1: 6, swap: 0.49 }, 3), 1);
  assert.equal(pressureSlots({ load1: 5, swap: 0.5 }, 3), 1);
  assert.equal(pressureSlots({ load1: 5, swap: 0.91 }, 3), 0);
});

test('the task waits under swap pressure and resumes with its work budget', async t => {
  let pressure = { load1: 8, swap: 0.91 };
  let boards = 0;
  const tasks = createTasks({
    directory: '/tmp', concurrency: 3, pressure: () => pressure,
    store: { tasks: () => [], profileAnswers: () => [], saveTask() {} },
    service: { async discoverTaskBoard() { boards++; return { roles: [] }; } },
  });
  t.after(() => tasks.close());
  const { id } = tasks.create({ goal: 'Prepare applications', profile: {}, limit: 1, sources: ['http://127.0.0.1/board'] });
  await pause(50);
  assert.equal(boards, 0);
  assert.equal(tasks.get(id).status, 'discovering');
  pressure = { load1: 8, swap: 0.3 };
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && tasks.get(id).status !== 'complete') await pause(50);
  assert.equal(boards, 1);
  assert.equal(tasks.get(id).status, 'complete');
  assert.ok(tasks.get(id).passes[0].throttledMs >= 50);
});
