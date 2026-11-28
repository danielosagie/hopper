import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from './errors.mjs';

export const fixtureUploads = new Set(['anorha-test.pdf', 'anorha-test.png']);
export const validPostingFile = name => typeof name === 'string' &&
  /^[^./\\\x00-\x1f\x7f][^/\\\x00-\x1f\x7f]{0,179}$/u.test(name);
const maxBytes = 20 * 1024 * 1024;
const fixtures = new URL('../fixtures/', import.meta.url);
const localOwner = stat => (!process.getuid || stat.uid === process.getuid()) && !(stat.mode & 0o077);

export async function stagePostingFiles(directory, data) {
  const names = [...new Set([data.resume, data.photo].filter(name => name != null))];
  if (!names.length) return;
  let folder;
  try {
    const root = await realpath(directory);
    const source = join(root, 'approved-files');
    folder = await mkdtemp(join(root, '.posting-files-'));
    const uploads = new Map();
    for (const name of names) {
      if (!validPostingFile(name)) throw Error('Invalid upload name.');
      let bytes;
      if (fixtureUploads.has(name)) bytes = await readFile(new URL(name, fixtures));
      else {
        const state = await lstat(source);
        if (!state.isDirectory() || !localOwner(state)) throw Error('Invalid upload directory.');
        const file = await open(join(source, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await file.stat();
          if (!stat.isFile() || !localOwner(stat) || stat.size > maxBytes) throw Error('Invalid upload file.');
          const buffer = Buffer.alloc(stat.size + 1);
          const { bytesRead } = await file.read({ buffer });
          if (bytesRead !== stat.size) throw Error('Upload changed.');
          bytes = buffer.subarray(0, bytesRead);
        } finally { await file.close(); }
      }
      const path = join(folder, name);
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
      uploads.set(name, { path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    return { uploads, close: () => rm(folder, { recursive: true, force: true }) };
  } catch {
    if (folder) await rm(folder, { recursive: true, force: true });
    throw new HttpError(403, 'commit_file_not_approved', 'The selected file is unavailable in the private approved-files directory.');
  }
}
