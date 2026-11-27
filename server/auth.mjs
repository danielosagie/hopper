import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function readOrCreateToken(path) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await chmod(path, 0o600);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const temporary = path + '.' + randomBytes(8).toString('hex');
    try {
      await writeFile(temporary, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
      await link(temporary, path).catch(error => { if (error.code !== 'EEXIST') throw error; });
    } finally {
      await rm(temporary, { force: true });
    }
  }
  const token = (await readFile(path, 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('The token file must contain a 64-digit hexadecimal token.');
  return token;
}

export function authorized(header, token) {
  const supplied = Buffer.from(header?.match(/^Bearer (\S+)$/i)?.[1] ?? '');
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(expected, supplied);
}
