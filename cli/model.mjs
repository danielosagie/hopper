import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { modelCache, qwen3 } from '../src/model.mjs';
import { HttpError } from '../server/errors.mjs';

const weights = 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/1872720/Qwen3-4B-Instruct-2507-Q4_K_M.gguf';

const checksum = '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597';

async function* verify(source) {
  const hash = createHash('sha256');
  for await (const chunk of source) {
    hash.update(chunk);
    yield chunk;
  }
  if (hash.digest('hex') !== checksum) throw Error('The model checksum did not match.');
}

export async function pullModel() {
  const directory = modelCache();
  const path = join(directory, qwen3.file);
  if ((await stat(path).catch(() => undefined))?.size > 0) return path;
  const temporary = path + '.' + randomUUID();
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const response = await fetch(weights, { signal: AbortSignal.timeout(30 * 60 * 1000) });
    if (!response.ok || !response.body) throw Error('Download returned HTTP ' + response.status);
    await pipeline(response.body, verify, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    await link(temporary, path).catch(error => { if (error.code !== 'EEXIST') throw error; });
    return path;
  } catch {
    throw new HttpError(503, 'model_download', 'Hopper could not download the default model.');
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}
