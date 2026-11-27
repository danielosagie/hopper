import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { openStore } from './store.mjs';

function writeTraces(port, { directory, migrate }) {
  const store = openStore(directory, { migrate });
  let flushTimer;
  let queued = [];
  let batch;
  const reply = (id, error) => port.postMessage({ id, error: error && String(error) });
  function drain() {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    store.drain();
  }
  function enqueue() {
    clearImmediate(batch);
    batch = undefined;
    const records = queued;
    queued = [];
    if (!records.length) return;
    try {
      store.enqueue(records.map(({ record }) => record));
      for (const { id } of records) reply(id);
    } catch (error) {
      for (const { id } of records) reply(id, error);
      throw error;
    }
    flushTimer ??= setTimeout(() => {
      try { drain(); } catch { /* The queue remains durable. Retry on the next flush. */ }
    }, 250);
  }
  port.on('message', message => {
    const { id, operation } = message;
    if (operation === 'append') {
      queued.push(message);
      batch ??= setImmediate(() => { try { enqueue(); } catch {} });
      return;
    }
    try {
      enqueue();
      drain();
      if (operation === 'close') store.close();
      reply(id);
    } catch (error) { reply(id, error); }
    if (operation === 'close') port.close();
  });
  reply(0);
}

if (!isMainThread) writeTraces(parentPort, workerData);

export async function startTraceWriter(directory, migrate) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { directory, migrate }, execArgv: [] });
  const pending = new Map();
  let sequence = 0;
  let stopped;
  const fail = error => {
    stopped = error;
    for (const finish of pending.values()) finish(error);
    pending.clear();
  };
  worker.on('error', fail);
  worker.on('exit', () => fail(Error('Trace writer stopped')));
  worker.on('message', ({ id, error }) => {
    pending.get(id)?.(error && Error(error));
    pending.delete(id);
  });
  const wait = id => new Promise((resolve, reject) => pending.set(id, error => error ? reject(error) : resolve()));
  const call = (operation, record) => {
    if (stopped) return Promise.reject(stopped);
    const id = ++sequence;
    const result = wait(id);
    try { worker.postMessage({ id, operation, record }); }
    catch (error) { pending.get(id)(error); pending.delete(id); }
    return result;
  };
  await wait(0);
  return {
    append: record => call('append', { ...record, ownerPid: process.pid }),
    flush: () => call('flush'),
    close: () => call('close').finally(() => worker.terminate()),
  };
}
