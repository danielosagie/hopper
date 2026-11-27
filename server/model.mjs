import { join } from 'node:path';
import { access, chmod, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { local, qwen3, startLocal } from '../src/model.mjs';

export function localBinder(directory, { model = true, modelUrl } = {}) {
  let startup;
  if (modelUrl) {
    const url = new URL(modelUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw Error('The model URL must be an HTTP origin on 127.0.0.1.');
    }
    return { ask: (input, schema) => local(input, url.origin, schema) };
  }
  if (!model) return {};

  return {
    async ask(input, schema) {
      const root = process.env.FC_LLAMA_HOME ?? join(homedir(), '.local/share/form-compiler-f1');
      await access(join(root, qwen3.file)).catch(() => {
        throw Error('Local Qwen weights are missing. Set FC_LLAMA_HOME or start the service with --no-model.');
      });
      const cold = !startup;
      if (cold) {
        const logPath = join(directory, 'model.log');
        startup = (async () => {
          await (await open(logPath, 'a', 0o600)).close();
          await chmod(logPath, 0o600);
          return startLocal({ logPath });
        })();
      }
      let runtime;
      try {
        runtime = await startup;
        if (runtime.timing.error) throw Error(runtime.timing.error);
      } catch (error) {
        startup = undefined;
        throw error;
      }
      const result = await local(input, runtime.url, schema);
      return cold ? { ...result, startupTiming: runtime.timing.timing } : result;
    },
    async stop() {
      if (startup) await (await startup).stop();
    },
  };
}
