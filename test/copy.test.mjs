import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

test('compiler-authored copy avoids indirect action prompts', async () => {
  const banned = [
    ['needs', 'your', 'attention'], ['your', 'attention', 'is', 'needed'], ['attention', 'needed'],
    ['need(?:s)?', 'you\\b'], ['needs', 'your', 'answers?'], ['(?:needs|requires)', 'your', 'input'],
    ['action', '(?:required|needed)'], ['waiting', '(?:on|for)', 'you'],
  ].map(words => new RegExp(words.join(' '), 'i'));
  const folders = ['src', 'server', 'sdk', 'cli', 'dashboard', 'extension'];
  const files = (await Promise.all(folders.map(async folder => (await readdir(folder))
    .filter(path => /\.(?:mjs|js|html)$/.test(path)).map(path => folder + '/' + path)))).flat();
  for (const path of [...files, 'README.md']) {
    const text = await readFile(path, 'utf8');
    for (const phrase of banned) assert.doesNotMatch(text, phrase, path);
  }
});
