import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, openService } from '../../cli/runtime.mjs';
import { createHopper, createHopperClient } from '../../sdk/index.mjs';

export function liveUrl() {
  const args = process.argv.slice(2);
  if (!args.length) return;
  if (args.length !== 2 || args[0] !== '--live') throw Error('Pass --live <url> or run with the bundled fixture.');
  return new URL(args[1]).href;
}

export function proved(result) {
  if (!result.ok) throw Error(result.error.message + ' ' + result.error.fix);
  return result;
}

export async function withService(options, fn) {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-example-'));
  let service;
  try {
    service = await openService({ directory, port: 0, migrate: false, model: false, ...options.server }, options);
    const settings = { baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() };
    return await fn({ api: createHopper(settings), advanced: createHopperClient(settings) });
  } finally {
    await service?.close();
    await rm(directory, { recursive: true, force: true });
  }
}

export async function withHopper(fixture, fn) {
  const url = liveUrl();
  if (url) return fn(await connect(), url);
  return withService({ offline: true }, client => fn(client, fixture));
}
