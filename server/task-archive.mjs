import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const maxResponseBytes = 12 * 1024 * 1024;

// A fresh browser context replays fenced responses. The archive never stores writes.
export function taskArchive(directory, taskId, replayOnly) {
  const root = join(directory, 'task-pages', taskId);
  const file = (method, url) => join(root, createHash('sha256').update(method + '\n' + url).digest('hex'));
  return {
    replayOnly,
    async read(method, url) {
      try {
        const data = await readFile(file(method, url));
        const newline = data.indexOf(10);
        return { ...JSON.parse(data.subarray(0, newline)), body: data.subarray(newline + 1) };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    },
    async write(method, url, { body, ...meta }) {
      if (body.length > maxResponseBytes) return;
      const path = file(method, url);
      const temporary = path + '.' + randomUUID();
      await mkdir(root, { recursive: true, mode: 0o700 });
      try {
        await writeFile(temporary, Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n'), body]), { mode: 0o600 });
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
    },
  };
}
