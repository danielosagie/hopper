import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserWorker } from './ports.mjs';

test('CDP expectations, reflexes and watchers act at different points in the same timed fixture', { timeout: 35000 }, async () => {
  const worker = browserWorker();
  const call = worker.request;
  try {
    await call('open', { task: 'dev-undo-toast', seed: 1967, mode: 'C+E+F' });
    const action = await call('act', {
      watch: { event: 'appears', target: 'Undo archive' },
      action: { op: 'reflex', kind: 'catch-click', trigger: 'Archive draft', target: 'Undo archive' },
      expect: { state: 'text', target: 'Draft restored' },
    });
    assert.equal(action.ok, true, action.reason);
    assert.ok(action.view.events.some(event => event.text.includes('Undo archive')));
    const checked = await call('check');
    assert.equal(checked.success, true);
    assert.deepEqual(checked.marks.map(mark => mark.event), ['visible', 'acted', 'closed']);
    await call('close');
  } finally {
    await worker.close();
  }
});

test('settle observes the action request before returning a changed view', { timeout: 35000 }, async () => {
  const worker = browserWorker();
  const call = worker.request;
  try {
    await call('open', { task: 'dev-project-list', seed: 1967, mode: 'B', calibration: { quietMs: 35, timeoutMs: 3000 } });
    await call('observe');
    const action = await call('act', { action: { op: 'click', target: 'Load projects' } });
    assert.equal(action.ok, true, action.reason);
    assert.match(action.changed.text, /60 projects loaded/);
    assert.ok(action.signals.network.length > 1);
    assert.ok(action.signals.pixels.length >= 2);
    await call('close');
  } finally {
    await worker.close();
  }
});
