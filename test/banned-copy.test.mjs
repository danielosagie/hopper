import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const banned = /\b(?:needs your attention|your attention is needed|attention needed|needs? you|needs your answers?|needs your input|requires your input|action required|action needed|waiting on you|waiting for you)\b/i;

test('product copy states the question or next step directly', async () => {
  const matches = [];
  for (const directory of ['cli', 'dashboard', 'extension', 'hosted', 'integrations', 'sdk', 'server', 'src']) {
    const root = new URL('../' + directory + '/', import.meta.url);
    for (const file of await readdir(root, { recursive: true })) {
      if (!/\.(?:html|m?js|css|py|json)$/.test(file)) continue;
      const lines = (await readFile(new URL(file, root), 'utf8')).split('\n');
      lines.forEach((line, index) => {
        if (banned.test(line)) matches.push(directory + '/' + file + ':' + (index + 1));
      });
    }
  }
  assert.deepEqual(matches, []);
});
