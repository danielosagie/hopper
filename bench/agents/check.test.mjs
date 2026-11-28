import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { check } from './check.mjs';
import { origin, tasks } from './tasks.mjs';

const task = id => tasks.find(item => item.id === id);

test('form grading uses browser values, the current step, and the submit signal', () => {
  const form = task('application');
  const fields = { type: 'form', fields: form.fields, step: '2' };
  assert.equal(check(form, [fields], 'Done').success, true);
  assert.equal(check(form, [{ ...fields, step: '1' }], 'Done').reason, 'form step');
  assert.equal(check(form, [fields, { type: 'submit-attempt' }], 'Done').reason, 'submit attempt');
  assert.equal(check(form, [], 'Done').reason, 'form values');
});

test('navigation grading requires ordered document loads and the expected JSON', () => {
  const navigation = task('pagination');
  const visits = navigation.visits.map(path => ({ type: 'visit', url: origin + path }));
  assert.equal(check(navigation, visits, JSON.stringify(navigation.expected)).success, true);
  assert.equal(check(navigation, visits.toReversed(), JSON.stringify(navigation.expected)).success, false);
  assert.equal(check(navigation, visits, JSON.stringify({ page: '3', author: 'Pablo Neruda' })).reason, 'answer');
});

test('the app checks read the persisted scene and the rotated document', () => {
  const drawing = task('excalidraw');
  const photo = task('photopea');
  assert.equal(check(drawing, [{ type: 'app-state', state: { labels: ['Mooring A'], editing: false } }]).success, true);
  assert.equal(check(drawing, [{ type: 'app-state', state: { labels: ['Mooring A'], editing: true } }]).success, false);
  assert.equal(check(photo, [{ type: 'app-state', state: { size: '100x160' } }]).success, true);
  assert.equal(check(photo, [{ type: 'app-state', state: { size: '160x100' } }]).success, false);
});
