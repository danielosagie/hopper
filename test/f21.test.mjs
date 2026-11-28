import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bankEntry } from '../server/task-answer-bank.mjs';
import { taskFieldAnswers } from '../server/task-questions.mjs';
import { scoreRoles, selectRoles } from '../server/task-ranking.mjs';
import { locationResponses } from '../extension/offline-location.js';
import { bindingFields, compatible } from '../src/bind.mjs';
import { matches } from '../src/prove.mjs';

test('rank caps company aliases and ranks similar titles below a distinct role', () => {
  const roles = [
    { id: '1', company: 'Acme Inc.', title: 'Software Engineer, Backend', requirements: '4+ years of experience with Python' },
    { id: '2', company: 'ACME', title: 'Software Engineer, Backend', requirements: '4+ years of experience with Python' },
    { id: '3', company: 'Acme', title: 'Software Engineer, Frontend' },
    { id: '4', company: 'Acme', title: 'Staff Software Engineer', requirements: '10 years of professional experience' },
    { id: '5', company: 'Other', title: 'Software Engineer', location: 'New York, NY' },
  ];
  const fit = scoreRoles(roles, { years: 5, skills: 'Python', title: 'Software Engineer' }, { locations: ['New York'] });
  assert.ok(fit[0].ruleScore > fit[3].ruleScore);
  assert.ok(fit[0].fitReasons.includes('Posting mentions Python'));
  assert.ok(fit[3].fitReasons.includes('Below the stated 10-year experience minimum'));
  assert.ok(fit[4].ruleScore > fit[0].ruleScore);
  const kept = selectRoles(fit, [], 40, 2).filter(role => role.kept);
  assert.deepEqual(kept.map(role => role.id), ['2', '3', '5']);
});

const controlFor = (question, options) => ({
  question, kind: 'choice', node: { attrs: { type: 'radio' } }, choices: options.map(label => ({ label })),
});

test('reuse matching options and keep role-specific facts scoped', () => {
  const gender = { question: 'Gender identity', kind: 'choice', options: ['Female', 'Male', 'Decline to self-identify'] };
  const bank = [bankEntry(gender, gender.options[2])];
  const bankAnswer = taskFieldAnswers([], 1, 2, bank).explicitAnswer;
  const same = controlFor('Gender *', [...gender.options].reverse());
  const changed = controlFor('Gender *', [...gender.options, 'Self describe']);
  assert.equal(bankAnswer(same, [same]).value, 'Decline to self-identify');
  const spelling = controlFor('Gender', ['Female', 'Male', 'Decline To Self Identify']);
  assert.equal(bankAnswer(spelling, [spelling]).value, 'Decline To Self Identify');
  assert.equal(bankAnswer(changed, [changed]), undefined);
  assert.equal(bankAnswer(same, [same, same]), undefined);
  assert.equal(bankEntry({ question: 'I consent to future contact', kind: 'toggle' }, true), undefined);
  const field = controlFor('Are you legally authorized to work in the country for which you are applying? ✱', ['Yes', 'No']);
  const scoped = location => taskFieldAnswers([], 1, 2, [], {
    role: { location }, profile: { country: 'United States', authorized: 'Yes' },
  }).explicitAnswer?.(field, [field]);
  assert.equal(scoped('New York, NY').value, 'Yes');
  assert.equal(scoped('New York, NY / Toronto'), undefined);
  assert.equal(scoped('Remote'), undefined);
});

test('offline locations keep exact recipe URLs and full city matches', () => {
  const page = 'https://jobs.lever.co/acme/948b07ca-c552-4c91-ab51-093becf326af/apply';
  const url = 'https://jobs.lever.co/searchLocations?text=New+York';
  const body = '[]';
  assert.deepEqual(locationResponses(page, [{ url, body }, { url: url + '&email=example.com', body },
    { url: 'https://example.com/searchLocations?text=New+York', body }]), [[url, body]]);
  assert.ok(matches('location', 'New York, New York, United States', 'New York, NY, USA'));
  assert.ok(!matches('location', 'New York, New York, United States', 'New York, MO, USA'));
});

test('a sealed document can read a cached location with no browser request', { timeout: 20000 }, async () => {
  const { chromium } = await import('playwright');
  const { locationReplaySource } = await import('../extension/offline-location.js');
  const { swapReady } = await import('../src/timing.mjs');
  await swapReady();
  const entry = 'https://jobs.lever.co/acme/948b07ca-c552-4c91-ab51-093becf326af/apply';
  const url = 'https://jobs.lever.co/searchLocations?text=New+York';
  const data = [{ name: 'New York, NY, USA', id: 'synthetic-locality' }];
  const browser = await chromium.launch();
  try {
    const external = [];
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => {
      if (route.request().url() === entry) return route.fulfill({
        headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "connect-src 'none'" },
        body: '<!doctype html><title>Local response fixture</title>',
      });
      external.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript({ content: locationReplaySource(entry, [{ url, body: JSON.stringify(data) }]) });
    const page = await context.newPage();
    await page.goto(entry);
    const result = await page.evaluate(async requested => {
      const read = (method, url) => new Promise(resolve => {
        const request = new XMLHttpRequest();
        request.open(method, url);
        request.onload = () => resolve({ status: request.status, data: JSON.parse(request.responseText) });
        request.onerror = () => resolve({ status: request.status });
        request.send();
      });
      return [await read('GET', requested), await read('GET', requested + '&extra=value'), await read('POST', requested)];
    }, url);
    assert.deepEqual(result, [{ status: 200, data }, { status: 0 }, { status: 0 }]);
    assert.deepEqual(external, []);
  } finally { await browser.close(); }
});


test('a preferred name and future sponsorship use the corresponding profile facts', () => {
  const data = { first: 'Morgan', authorized: 'Yes', sponsor: 'No', country: 'United States' };
  const node = { type: 1, tag: 'input', visible: true, attrs: { type: 'text' }, children: [], frame: 1 };
  const name = { node, id: 1, kind: 'text', label: 'Preferred Name *', group: 'Application' };
  const bindName = values => bindingFields({ family: 'ashby' }, [name], [node], values).fields[0].rule;
  assert.equal(bindName(data), undefined);
  assert.equal(bindName({ ...data, preferredName: 'Mo' }), 'preferredName');
  const preferredLast = { ...name, label: 'Preferred Last Name *' };
  assert.equal(bindingFields({ family: 'greenhouse' }, [preferredLast], [node], { last: 'Example' }).fields[0].rule, undefined);
  assert.equal(bindingFields({ family: 'greenhouse' }, [preferredLast], [node], {
    last: 'Example', preferredLastName: 'Sample',
  }).fields[0].rule, 'preferredLastName');
  const future = controlFor('Will you require immigration sponsorship at any point in the future to maintain authorization to work in the United States? *', ['Yes', 'No']);
  assert.equal(compatible(future, 'authorized', data), false);
  assert.equal(compatible(future, 'sponsor', data), true);
  const multipleCountries = controlFor('Will you now or in the future require employer sponsorship to work in the United States, Greece or Canada?', ['Yes', 'No']);
  assert.equal(compatible(multipleCountries, 'sponsor', data), false);
});
