import assert from 'node:assert/strict';
import test from 'node:test';
import { storagePaused, storageStatus } from '../bench/desktop/host.mjs';

test('desktop storage uses physical reserve and honors a paused or critical guard', async () => {
  const report = {
    CheckedUtc: '2026-11-30T14:00:00Z', Phase: 'low', PausedByGuard: false,
    AvailableReserveGiB: 16, PhysicalReserveGiB: 41.14,
  };
  const read = async () => JSON.stringify(report);
  const fresh = await storageStatus({ read, now: () => Date.parse(report.CheckedUtc),
    query: () => assert.fail('A fresh report does not require a pool query.') });
  assert.equal(storagePaused(fresh), false);
  assert.equal(storagePaused({ ...fresh, phase: 'warning' }), false);
  assert.equal(storagePaused({ ...fresh, phase: 'critical' }), true);
  assert.equal(storagePaused({ ...fresh, pausedByGuard: true }), true);
  assert.equal(storagePaused({ ...fresh, physicalReserveGiB: 20 }), false);
  const stale = await storageStatus({ read, now: () => Date.parse(report.CheckedUtc) + 120000,
    query: async () => 19.99 });
  assert.equal(stale.physicalReserveGiB, 19.99);
  assert.equal(storagePaused(stale), true);
  assert.equal(storagePaused(undefined), false);
});
