import { measured, swapReady } from '../src/timing.mjs';

export function verificationQueue(store, ask) {
  const ready = new Set();
  let running;

  async function drain() {
    for (const id of ready) {
      try {
        const job = store.verificationJob(id);
        if (!job) continue;
        const run = await measured(async () => {
          await swapReady();
          return ask(job.input, job.schema);
        });
        store.finishVerification(id, run);
      } catch (error) {
        console.error('Binding verification queue:', error.message);
      } finally {
        ready.delete(id);
      }
    }
  }

  function schedule(id) {
    if (!ask) return;
    ready.add(id);
    running ??= new Promise(resolve => setImmediate(resolve)).then(drain).finally(() => { running = undefined; });
    running.catch(error => console.error('Binding verification queue:', error.message));
  }

  if (ask) for (const id of store.pendingVerification()) schedule(id);
  return { schedule, idle: async () => { await running; } };
}
