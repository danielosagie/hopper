import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerMatches, oracle, tasks, ticketFor, verify } from './check.mjs';
import { accounts, proofContents, queue } from './fixtures/data.mjs';

const groups = ['exhibits', 'broadcast', 'dispatch', 'prints', 'invoices'];
const sample = app => tasks.find(task => task.app === app);

test('the blind set has six unique, actionable tasks per app and changing observations across repeats', () => {
  assert.equal(tasks.length, 30);
  assert.equal(new Set(tasks.map(task => task.id)).size, 30);
  assert.deepEqual(tasks.map(task => task.app), groups.flatMap(app => Array(6).fill(app)));
  for (const task of tasks) {
    assert.match(task.id, /^[a-z0-9]+(?:-[a-z0-9]+)+$/);
    assert.ok(task.instruction.length >= 100);
    const states = [oracle(task, 0, false), oracle(task, 1, false), oracle(task, 0, true)];
    assert.equal(new Set(states.map(state => JSON.stringify(state))).size, 3, task.id);
    assert.ok(states.every(state => !JSON.stringify(state).includes('"@')), task.id);
  }
  assert.deepEqual(tasks.filter(task => task.app === 'invoices').map(task => task.check.person).sort(), [...accounts].sort());
});

test('the account queue always requires loading beyond its first page', () => {
  for (const drift of [false, true]) {
    const rows = queue(ticketFor(sample('invoices'), 0, drift), drift);
    assert.equal(new Set(rows).size, rows.length);
    for (const person of accounts) assert.ok(rows.indexOf(person) >= 10);
  }
});

test('the answer checker accepts equivalent formats and rejects wrong values', () => {
  const required = oracle(sample('dispatch'), 0, false).answer;
  const { count, loadId, weight, bay } = required;
  assert.ok(answerMatches(`**${count} matching rows.** Load ID ${loadId}, ${weight} kg, bay ${bay}.`, required));
  assert.ok(answerMatches(JSON.stringify({ answer: { 'row count': count, 'load id': loadId, weight, bay } }), required));
  for (const key of Object.keys(required)) assert.equal(answerMatches({ ...required, [key]: '99' }, required), false);
  assert.ok(answerMatches('The receipt code is PV-1ABCDEF.', { receipt: 'PV-1ABCDEF' }));
  assert.equal(answerMatches('PV-1ABCDEF or PV-OTHER', { receipt: 'PV-1ABCDEF' }), false);
});

test('the checker requires ordered rich text and both the correct upload name and contents', () => {
  const broadcast = sample('broadcast');
  const expected = oracle(broadcast, 0, false);
  const { bold, suffix } = expected.fields.announcement;
  const evaluate = announcement => verify({ task: broadcast, repeat: 0, state: {
    app: broadcast.app, ticket: ticketFor(broadcast, 0, false), drift: false, ...expected,
    fields: { ...expected.fields, announcement },
  } }).pass;
  assert.ok(evaluate([{ text: bold, bold: true }, { text: ' ' + suffix, bold: false }]));
  assert.equal(evaluate([{ text: suffix, bold: false }, { text: bold, bold: true }]), false);
  assert.equal(evaluate([{ text: bold + ' ' + suffix, bold: true }]), false);

  const task = sample('prints');
  const target = oracle(task, 0, false);
  const state = { app: task.app, ticket: ticketFor(task, 0, false), drift: false, ...target };
  assert.ok(verify({ task, repeat: 0, state: { ...state, fields: { ...state.fields, fileContents: proofContents } } }).pass);
  assert.equal(verify({ task, repeat: 0, state }).pass, false);
});

test('revised replay selects a stored Hopper plan when the pinned API supports rebasing', async () => {
  const { replayCalls } = await import('./replay.mjs');
  const prior = { url: 'http://127.0.0.1/original', nativePlans: [{ id: 'a', code: 'return "ok";' }] };
  const current = { url: 'http://127.0.0.1/revised', hopperId: 'fresh', tools: [
    { name: 'hopper_execute', inputSchema: { properties: { rebase: {} } } },
  ] };
  assert.deepEqual(replayCalls([
    { name: 'hopper_execute', args: { code: 'return "ok";', sessionId: 'old' }, text: '{"planId":"a"}' },
  ], prior, current), [{ name: 'hopper_execute', args: { planId: 'a', rebase: true } }]);
  assert.deepEqual(replayCalls([
    { name: 'hopper_execute', args: { planId: 'a', sessionId: 'old' } },
  ], prior, { ...current, tools: [] }), [{ name: 'hopper_execute', args: { code: 'return "ok";' } }]);
});
