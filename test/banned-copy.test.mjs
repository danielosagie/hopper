import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const banned = /\b(?:needs your attention|your attention is needed|attention needed|needs? you|needs your answers?|needs your input|requires your input|action required|action needed|waiting on you|waiting for you)\b/i;

test('product copy states the question or next step directly', async () => {
  const root = new URL('../', import.meta.url);
  const matches = [];
  const files = ['README.md', 'CHANGELOG.md'];
  for (const directory of ['bench/desktop', 'cli', 'dashboard', 'docs', 'examples', 'extension', 'hosted', 'integrations', 'sdk', 'server', 'src']) {
    const entries = await readdir(new URL(directory + '/', root), { recursive: true });
    files.push(...entries.filter(file => /\.(?:html|m?js|css|py|json|md|cs|swift)$/.test(file)).map(file => directory + '/' + file));
  }
  for (const file of files) {
    const lines = (await readFile(new URL(file, root), 'utf8')).split('\n');
    lines.forEach((line, index) => {
      if (banned.test(line)) matches.push(file + ':' + (index + 1));
    });
  }
  assert.deepEqual(matches, []);
});
