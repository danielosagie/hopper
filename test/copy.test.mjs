import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

test('compiler-authored copy avoids indirect action prompts', async () => {
  const banned = [
    ['needs', 'your', 'attention'], ['your', 'attention', 'is', 'needed'], ['attention', 'needed'],
    ['need(?:s)?', 'you\\b'], ['needs', 'your', 'answers?'], ['(?:needs|requires)', 'your', 'input'],
    ['action', '(?:required|needed)'], ['waiting', '(?:on|for)', 'you'],
  ].map(words => new RegExp(words.join(' '), 'i'));
  const files = (await readdir('src')).filter(path => path.endsWith('.mjs')).map(path => 'src/' + path);
  for (const path of [...files, 'README.md']) {
    const text = await readFile(path, 'utf8');
    for (const phrase of banned) assert.doesNotMatch(text, phrase, path);
  }
});
