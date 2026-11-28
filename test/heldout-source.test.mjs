import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { tasks } from '../bench/agents/heldout/tasks.mjs';

const fixtureStrings = [
  'Priya Vandermolen', 'NW-4417', '4 – Good', 'Faster checkout please', 'tidepool_88',
  'Larkspur Falls', 'Garden Suite', 'Include breakfast', 'Bramblewood Co-op', 'Brass hinges',
  'Quill Lane', 'Oakhaven Port', 'Hex bolt M6', 'WS-220', 'Cocoa Nib Granola', 'Lemon Thyme Tea',
  'restockingPercent', 'fix2291Date', 'Andorra la Vella', 'Heron count at Millbrook weir',
  'Ines Calloway', 'The Lighthouse Ledger', 'Keeping the Lighthouse', 'LH-221.7', 'defaultDays',
  'Mei-Lin Duarte', 'peakMonth', 'blueTriangles', 'A1,C3,E5,F6', 'Odalys Ferreira-Kim',
  'Theo Marchetti', 'Staff member extension', 'SL482', 'QX7', 'Cobalt Hardware Depot',
  'Folding step stool', 'GLEN-58Q2', 'Happy housewarming, Ada!',
];

test('H9 task IDs and fixture strings stay out of product source', () => {
  const paths = tasks.map(task => new URL(task.path, 'http://127.0.0.1:8765').pathname);
  const patterns = [...new Set([...tasks.map(task => task.id), ...paths, ...fixtureStrings])];
  const result = spawnSync('grep', ['-RinF', '-f', '-', 'src'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', input: patterns.join('\n') + '\n',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout || result.stderr);
});
