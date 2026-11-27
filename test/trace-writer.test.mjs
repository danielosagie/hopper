import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStore } from '../server/store.mjs';

const writerUrl = new URL('../server/trace-writer.mjs', import.meta.url).href;

test('replays a durable trace after the service dies before projecting the queue', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-recover-trace-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { startTraceWriter } from ${JSON.stringify(writerUrl)};
    const writer = await startTraceWriter(process.argv[1], false);
    const base = { host: 'fixture.invalid', kind: 'fill', startedAt: new Date().toISOString(), url: 'https://fixture.invalid/form' };
    await Promise.all([
      writer.append({ create: { ...base, id: 'interrupted' } }),
      writer.append({ create: { ...base, id: 'completed' }, steps: [['completed', 1, { phase: 'prove', view: { text: 'Field proof' } }]],
        save: { id: 'completed', host: base.host, fingerprint: null, status: 'passed', totalMs: 10,
          metadata: {}, trace: { proof: [{ match: true }] }, recipeFamilies: [], recipes: [] } }),
    ]);
    process.kill(process.pid, 'SIGKILL');
  `, directory], { stdio: 'ignore' });
  assert.deepEqual(await once(child, 'exit'), [null, 'SIGKILL']);
  const database = new DatabaseSync(join(directory, 'runs.sqlite'), { readOnly: true });
  try { assert.equal(database.prepare('SELECT COUNT(*) AS queued FROM trace_queue').get().queued, 2); }
  finally { database.close(); }
  for (let restart = 0; restart < 2; restart++) {
    const store = openStore(directory, { migrate: false });
    try {
      assert.equal(store.get('interrupted').status, 'interrupted');
      const row = store.get('completed');
      assert.equal(row.status, 'passed');
      assert.deepEqual(row.proof, [{ match: true }]);
      assert.deepEqual(row.steps, [{ sequence: 1, phase: 'prove', view: { text: 'Field proof' } }]);
    } finally { store.close(); }
  }
});
