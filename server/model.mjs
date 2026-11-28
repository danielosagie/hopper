import { join } from 'node:path';
import { access, chmod, open } from 'node:fs/promises';
import { HttpError } from './errors.mjs';
import { cloudBinding, llamaHome, local, qwen3, startLocal } from '../src/model.mjs';
import { clock } from '../src/timing.mjs';

export function localBinder(directory, { model = true, modelUrl, start = startLocal, injected = false } = {}) {
  if (injected) return { health: () => ({ status: 'external', source: 'injected' }) };
  if (modelUrl) {
    let url;
    try { url = new URL(modelUrl); } catch {}
    if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw configError('The model URL must be an HTTP origin on 127.0.0.1.');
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
      const root = llamaHome();
      await access(join(root, qwen3.file)).catch(() => {
        throw Error('Local Qwen weights are missing. Run hopper model pull or set HOPPER_LLAMA_HOME.');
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

export function configuredModels({ mode, modelUrl, openaiUrl, openaiModel, openaiKey, anthropicKey, anthropicModel }) {
  if (![undefined, 'off', 'local', 'openai', 'anthropic', 'managed'].includes(mode)) throw configError('Unknown HOPPER_MODEL mode.');
  if (modelUrl && mode && mode !== 'local') throw configError('Use a loopback model URL with local mode.');
  if (mode === 'openai') {
    let url;
    try { url = new URL(openaiUrl); } catch {}
    if (!url || url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === '127.0.0.1') || !openaiModel) {
      throw configError('Set HOPPER_OPENAI_URL to an HTTPS API base or a loopback HTTP API base and set HOPPER_OPENAI_MODEL.');
    }
    return { model: false, bindingAsk: cloudBinding({ endpoint: url.href.replace(/\/$/, ''), key: openaiKey,
      model: openaiModel, provider: 'openai' }) };
  }
  if (mode === 'anthropic') {
    if (!anthropicKey) throw configError('Set ANTHROPIC_API_KEY for Anthropic mode.');
    return { model: false, bindingAsk: cloudBinding({ endpoint: 'https://api.anthropic.com', key: anthropicKey,
      model: anthropicModel ?? 'claude-opus-5-5', provider: 'anthropic' }) };
  }
  if (mode === 'local' && !modelUrl) throw configError('Set HOPPER_MODEL_URL to the loopback llama.cpp server origin.');
  return { model: mode === 'managed', modelUrl };
}

function configError(message) {
  return new HttpError(400, 'model_config', message);
}
