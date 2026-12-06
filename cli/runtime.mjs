import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHopperClient, createHopper } from '../sdk/index.mjs';
import { HttpError } from '../server/errors.mjs';
import { defaultDirectory } from '../server/config.mjs';
import { configuredModels } from '../server/model.mjs';
import { hopperEnv } from '../src/env.mjs';

export function modelOptions(flags) {
  const mode = flags['no-model'] ? 'off' : flags.model ?? (flags['model-url'] ? 'local' : hopperEnv('HOPPER_MODEL'));
  return configuredModels({ mode,
    modelUrl: flags['no-model'] ? undefined : flags['model-url'] ?? (mode !== 'off' ? hopperEnv('HOPPER_MODEL_URL') : undefined),
    openaiUrl: hopperEnv('HOPPER_OPENAI_URL'), openaiModel: hopperEnv('HOPPER_OPENAI_MODEL'), openaiKey: hopperEnv('HOPPER_OPENAI_API_KEY'),
    anthropicKey: process.env.ANTHROPIC_API_KEY, anthropicModel: hopperEnv('HOPPER_ANTHROPIC_MODEL'),
  });
}

export async function connect(baseUrl = hopperEnv('HOPPER_URL'), tokenPath) {
  let token;
  try { token = (await readFile(tokenPath ?? join(await defaultDirectory(), 'token'), 'utf8')).trim(); }
  catch {
    throw new HttpError(400, 'state_access', 'Hopper could not read the local token.',
      { fix: 'Start hopper serve and check the token file path it prints.' });
  }
  return { api: createHopper({ baseUrl, token }), advanced: createHopperClient({ baseUrl, token }) };
}

export async function openService(options, { offline, hosted, headed } = {}) {
  if (offline) {
    const { resolveF8 } = await import('../fixtures/f8/demo.mjs');
    const refuse = () => { throw new HttpError(403, 'offline_only', 'Offline mode opens bundled fixtures only.'); };
    options = { ...options, resolveEntry: url => resolveF8(url) ?? refuse(), admitNavigation: refuse };
  }
  if (headed) {
    const { playwrightBrowser } = await import('../server/browser-adapter.mjs');
    options = { ...options, browser: () => playwrightBrowser({ headed: true }) };
  }
  const { startServer } = hosted ? await import('../hosted/serve.mjs') : await import('../server/index.mjs');
  return startServer(options);
}
