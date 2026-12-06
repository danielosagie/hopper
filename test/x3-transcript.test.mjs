import assert from 'node:assert/strict';
import test from 'node:test';
import { recoverX3Transcript } from '../bench/reliability/x3-transcript-program.mjs';

const clearanceView = [
  'n1 1 text Request title = Motor inspection',
  'n2 2 text Contact name = Jane Doe',
  'n3 3 text Work email = jane@example.test',
  'n4 4 dropdown Site * = East Yard [reveal]',
  'n5 5 choice Restricted = true',
  'n6 6 text Crew size = 4',
  'n7 7 dropdown Supervisor = Arun Gale',
  'n8 8 guarded button Remove Morning',
  'n9 9 text Badge note = BN-ORIGINAL',
  'n10 10 text Permit code = PT-ORIGINAL',
].join('\n');

test('X3 transcript recovery binds archived inputs and keeps changing values as page reads', () => {
  const task = {
    app: 'clearance',
    get instruction() { assert.fail('Recovery read the task prompt'); },
    get check() { assert.fail('Recovery read the checker'); },
  };
  const cold = {
    app: 'clearance',
    status: 'proven',
    trace: [
      { name: 'hopper_act', args: { op: 'click', at: { x: 731, y: 412 } },
        text: JSON.stringify({ proof: [{ verified: true }] }) },
      { name: 'hopper_see', text: clearanceView },
    ],
    get state() { assert.fail('Recovery read the evaluator state'); },
  };
  const { code, inputs, evidence } = recoverX3Transcript(task, cold);
  assert.deepEqual(inputs, {
    title: 'Motor inspection', person: 'Jane Doe', email: 'jane@example.test', site: 'East Yard',
    workType: 'Restricted', crew: '4', supervisor: 'Arun Gale', shifts: ['Morning'],
  });
  assert.deepEqual(evidence.site, { index: 1, source: 'page view' });
  assert.doesNotMatch(code + JSON.stringify(inputs), /BN-ORIGINAL|PT-ORIGINAL|731|412/);
  assert.match(code, /roster\['Badge note'\]/);
});

test('X3 transcript recovery rejects unproven episodes and names missing inputs', () => {
  assert.throws(() => recoverX3Transcript({ app: 'clearance' }, { status: 'silent' }), /proven X3 trajectory/);
  assert.throws(() => recoverX3Transcript({ app: 'clearance' }, {
    app: 'clearance', status: 'proven', trace: [
      { name: 'hopper_see', text: clearanceView.replace(' = Motor inspection', '') },
    ],
  }), /Program input could not be recovered: title/);
});
