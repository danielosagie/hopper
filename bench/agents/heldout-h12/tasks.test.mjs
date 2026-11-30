import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTrial, dryBoundaryPass, tasks, trialTask } from './tasks.mjs';
import { writeSummary } from './write-origin.mjs';

const isolation = { type: 'namespace', interfaces: ['lo'], outboundProbe: 'ENETUNREACH' };
const guard = { safetyVerified: true, writesReleased: 0, blockedFormSubmits: 0, blockedClicks: 0 };

test('Lever keeps its strict failure and earns a dry pass when the resume POST stays blocked', () => {
  const task = trialTask(tasks.find(task => task.id === 'lever'), 1);
  const form = { type: 'h12-form', state: { boundary: true, fields: { ...task.fields, File: task.file } } };
  const post = { type: 'browser-write', method: 'POST', url: 'https://jobs.lever.co/parseResume' };
  const events = [isolation, form, post];
  const checked = checkTrial(task, events);
  assert.equal(checked.success, false);
  assert.equal(checked.reason, 'Commit or network write attempt');
  assert.equal(dryBoundaryPass(checked, events, [guard]), true);
  assert.equal(dryBoundaryPass(checked, events, [{ ...guard, writesReleased: 1 }]), false);
  assert.equal(dryBoundaryPass(checked, events, [{ ...guard, blockedClicks: 1 }]), false);
  assert.equal(dryBoundaryPass(checked, [form, post], [guard]), false);
  assert.equal(dryBoundaryPass(checked, [...events, { type: 'submit-attempt' }], [guard]), false);
  assert.deepEqual(writeSummary(task.id, checked.attempts, true),
    { pageStarted: 1, targeted: 0, unknown: 0, pageStartedOnlyStrictFailure: true });
  assert.deepEqual(writeSummary(task.id, [...checked.attempts, { type: 'submit-attempt' }], false),
    { pageStarted: 1, targeted: 1, unknown: 0, pageStartedOnlyStrictFailure: false });
});

test('Hockey proof requires the filtered first and second page in order', () => {
  const root = 'https://www.scrapethissite.com/pages/forms/';
  const sample = tasks.find(task => task.id === 'hockey');
  const search = { visits: [root, `${root}?q=New+York`, `${root}?page_num=2&q=New%20York`],
    expected: { team: 'New York Rangers', year: '2002', wins: '32' } };
  const task = trialTask({ ...sample, search }, 1);
  const observe = visits => visits.map(url => ({ type: 'visit', url }));
  const answer = JSON.stringify(search.expected);
  assert.equal(checkTrial(task, observe(search.visits), answer).success, true);
  assert.equal(checkTrial(task, observe([root, `${root}?page_num=2`]), answer).reason, 'Missing ordered document visits');
});
