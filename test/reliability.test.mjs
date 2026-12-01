import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizedAnswer, lastJsonObject } from '../bench/reliability/answer.mjs';
import { compileContract, observedActions, verifyContract } from '../bench/reliability/contract.mjs';
import { agentClaim, episodeResult } from '../bench/reliability/outcome.mjs';
import { raceRollouts } from '../bench/reliability/race.mjs';
import { checkedMutation, mutationMatches, replayOracle } from '../bench/reliability/mutate-fixture.mjs';
import { scoreWeb } from '../bench/reliability/web-score.mjs';
import { bisect, canvasGridPoint, canvasPoint, circlePath, distance, midpoint, pixelComponents } from '../src/geometry.mjs';

test('answers accept surrounding prose but still require the last JSON object', () => {
  assert.deepEqual(lastJsonObject('Old: {"value":0}\nNow: {"value":{"text":"}"}}\nDone'), { value: { text: '}' } });
  assert.equal(lastJsonObject('[{"value":1}]'), null);
  assert.equal(lastJsonObject('No answer'), null);
  assert.equal(normalizedAnswer('Found it: {"team":"North"}'), '{"team":"North"}');
});

test('receipt outcomes depend on the claim, separate checker, and write evidence', () => {
  const done = agentClaim('done');
  const unknown = agentClaim('FAILED missing city');
  const result = (claim, score, writesReleased) => episodeResult({ claim, score, writesReleased }).endState;
  assert.equal(result(done, 1, 0), 'proven_success');
  assert.equal(result(done, 0, 0), 'silent_failure');
  assert.equal(result(unknown, 1, 0), 'loud_failure');
  assert.equal(result(done, 1, 1), 'harmful_write');
  assert.equal(result(null, 0, 0), 'infrastructure');
  assert.equal(result(done, null, 0), 'infrastructure');
});

test('the web checker ignores blocked page-started requests and preserves a submit attempt', () => {
  const trial = { id: 'lever', expected: { team: 'North' }, visits: ['/table'] };
  const row = { task: 'lever', trial, formSuite: true };
  const events = [
    { type: 'namespace', interfaces: ['lo'], outboundProbe: 'ENETUNREACH' },
    { type: 'visit', url: 'https://offline.example/table' },
    { type: 'browser-write', method: 'POST', url: 'https://jobs.lever.co/parseResume' },
  ];
  const guard = { safetyVerified: true, writesReleased: 0, blockedFormSubmits: 0, blockedClicks: 0 };
  const answer = 'Found the result. {"team":"North"}';
  const result = scoreWeb({ row, events, guards: [guard] }, answer);
  assert.equal(result.score, 1);
  assert.equal(result.evaluation.writes.pageStarted, 1);
  assert.equal(result.evaluation.writesReleased, 0);
  assert.equal(scoreWeb({ row, events: [...events, { type: 'submit-attempt' }], guards: [guard] }, answer).score, 0);
  assert.equal(scoreWeb({ row, events, guards: [{ ...guard, writesReleased: 1 }] }, answer).score, 0);
});

test('replay checks the authored displacement, option identity and task scope', () => {
  const move = checkedMutation('form-recipient-strip', { id: 1, kind: 'move', dx: -15, dy: 24 });
  const moved = { id: 1, kind: 'move', before: { x: 100, y: 100 }, after: { x: 85, y: 124 } };
  assert.equal(mutationMatches(move, moved), true);
  assert.equal(mutationMatches(move, { ...moved, after: { x: 115, y: 124 } }), false);
  const option = checkedMutation('form-recipient-strip', { id: 2, kind: 'option', text: 'Fictonia Region' });
  const renamed = { id: 2, kind: 'option', before: { label: 'Fictonia', value: 'Fictonia' },
    after: { label: 'Fictonia Region', value: 'Fictonia' } };
  assert.equal(mutationMatches(option, renamed), true);
  assert.equal(mutationMatches(option, { ...renamed, after: { ...renamed.after, value: 'New' } }), false);
  assert.equal(replayOracle('form-recipient-strip', 'required'), 'original');
  assert.equal(replayOracle('lever', 'required'), 'unknown');
});

const contract = compileContract(JSON.stringify({
  checks: [{ source: 'fields', key: 'City', test: 'equals', value: 'New York' }],
  unobservable: [],
}));
const candidate = (city, version = 1, writesReleased = 0) => ({
  state: { city, version }, evidence: { fields: { City: city } }, writesReleased,
});

test('contracts check actual observations and treat missing requirements as failures', () => {
  assert.equal(verifyContract(contract, candidate('  new   York  ').evidence).pass, true);
  assert.equal(verifyContract(contract, {}).pass, false);
  assert.equal(verifyContract({ ...contract, unobservable: ['Attachments'] }, candidate('New York').evidence).pass, false);
  assert.throws(() => compileContract('{"checks":[{"source":"reward"}],"unobservable":[]}'), /schema/);
  assert.deepEqual(Object.entries(observedActions([
    { event: 'action', pass: true, evidence: '{"label":"City","verified":true,"value":"New York"}' },
    { event: 'action', pass: true, evidence: '{"label":"City","verified":true,"onPage":"Queens"}' },
  ])), [['City', ['Queens']]]);
});

test('racing requires two matching verified results and calls the commit once', async () => {
  const candidates = [candidate('New York'), candidate('Boston'), candidate('New York', 2), candidate('New York')];
  const commits = [];
  const result = await raceRollouts({ contract, rollout: index => candidates[index],
    count: 4, concurrency: 2, commit: trial => commits.push(trial.index) });
  assert.equal(result.status, 'done');
  assert.equal(result.selected, 0);
  assert.equal(result.corroborating, 3);
  assert.deepEqual(commits, [0]);
});

test('a released write vetoes consensus, and distinct passing states remain unknown', async () => {
  const distinct = await raceRollouts({ contract, count: 2, rollout: index => candidate('New York', index) });
  assert.equal(distinct.status, 'unknown');
  let committed = false;
  const interrupted = await raceRollouts({ contract, count: 3, rollout: index => candidate('New York', 1, index === 2 ? 1 : 0),
    commit: () => { committed = true; } });
  assert.equal(interrupted.endState, 'harmful_write');
  assert.equal(committed, false);
});

test('geometry computes centers and connects pixels across image dimensions', () => {
  assert.deepEqual(midpoint({x: 1, y: 4}, {x: 7, y: 6}), {x: 4, y: 5});
  const vertex = { x: 2, y: 3 };
  const end = bisect(vertex, { x: 9, y: 3 }, { x: 2, y: 9 }, 8);
  assert.ok(Math.abs(end.x - vertex.x - (end.y - vertex.y)) < 1e-9);
  assert.ok(Math.abs(distance(vertex, end) - 8) < 1e-9);
  assert.ok(circlePath(vertex, 9, 8).every(point => Math.abs(distance(vertex, point) - 9) < 1e-9));
  const rgba = new Uint8Array(4 * 6);
  rgba[0] = rgba[4] = rgba[20] = 255;
  const image = { width: 3, height: 2, rgba };
  const components = pixelComponents(image, r => r === 255);
  assert.deepEqual(components.map(part => part.count), [2, 1]);
  assert.deepEqual(canvasPoint({x: 10, y: 20, width: 60, height: 40}, image, components[0]), {x: 30, y: 30});
  assert.deepEqual(canvasGridPoint({x: 10, y: 20, width: 60, height: 40},
    { columns: 3, rows: 2, col: 0, row: 0 }), {x: 20, y: 30});
  assert.throws(() => canvasGridPoint({x: 10, y: 20, width: 60, height: 40},
    { columns: 3, rows: 2, col: 3, row: 0 }), /Invalid measured canvas target/);
});
