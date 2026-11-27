import { join } from 'node:path';
import { access, chmod, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { local, qwen3, startLocal } from '../src/model.mjs';
import { clock } from '../src/timing.mjs';

export function localBinder(directory, { model = true, modelUrl, start = startLocal, injected = false } = {}) {
  if (injected) return { health: () => ({ status: 'external', source: 'injected' }) };
  if (modelUrl) {
    const url = new URL(modelUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw Error('The model URL must be an HTTP origin on 127.0.0.1.');
    }
    return { health: () => ({ status: 'external', source: 'url' }),
      ask: (input, schema, signal) => local(input, url.origin, schema, undefined, signal) };
  }
  if (!model) return { health: () => ({ status: 'disabled' }) };

  let health = { status: 'starting', model: qwen3.name, starts: 0, restarts: 0 };
  let runtime;
  let loading;
  let restart;
  let cleanup;
  let stopped = false;
  let delay = 250;
  const abort = new AbortController();

  function reload() {
    if (stopped) return;
    restart = setTimeout(warm, delay);
    restart.unref();
    delay = Math.min(30000, delay * 2);
  }

  async function load() {
    const timer = clock();
    const startedAt = new Date().toISOString();
    const starts = health.starts + 1;
    const base = { model: qwen3.name, starts, restarts: starts - 1, startedAt };
    health = { ...base, status: starts === 1 ? 'starting' : 'reloading' };
    let next;
    try {
      const root = process.env.FC_LLAMA_HOME ?? join(homedir(), '.local/share/form-compiler-f1');
      await access(join(root, qwen3.file)).catch(() => {
        throw Error('Local Qwen weights are missing. Set FC_LLAMA_HOME or start the service with --no-model.');
      });
      const logPath = join(directory, 'model.log');
      await (await open(logPath, 'a', 0o600)).close();
      await chmod(logPath, 0o600);
      next = await start({ logPath, signal: abort.signal });
      if (next.timing.error) throw Error(next.timing.error);
      if (stopped) { await next.stop(); return; }
      runtime = next;
      delay = 250;
      health = { ...base, status: 'ready', startup: timer(), readyAt: new Date().toISOString() };
      next.exited.then(async () => {
        if (runtime !== next || stopped) return;
        runtime = undefined;
        health = { ...health, status: 'reloading', error: 'The local model exited.' };
        try { await (cleanup = next.stop()); }
        finally { reload(); }
      }).catch(() => {});
    } catch (error) {
      if (stopped) return;
      health = { ...base, status: 'unavailable', startup: timer(), error: error.message.replace(/^(?:Error:\s*)+/i, '') };
      reload();
    }
  }

  function warm() {
    if (stopped || runtime) return loading;
    loading ??= load().finally(() => { loading = undefined; });
    return loading;
  }

  return {
    warm,
    health: () => health,
    async ask(input, schema, signal) {
      if (!runtime) throw Error(health.error ?? 'The local model is loading.');
      return runtime.ask(input, schema, signal);
    },
    async stop() {
      stopped = true;
      abort.abort();
      clearTimeout(restart);
      await loading;
      await Promise.all([cleanup, runtime?.stop()]);
    },
  };
}
