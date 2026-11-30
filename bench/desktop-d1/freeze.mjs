import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const seed = 'hopper-windows-d1-2026-11-29';
const inventory = JSON.parse(readFileSync(new URL('windows-inventory.json', import.meta.url)));
const text = (id, app, before, after, change) => ({
  id, app, instruction: change + ' Save the already open document in place.',
  fixture: { text: before }, checker: { text: after },
});
const calc = (id, expression, result) => ({
  id, app: 'calculator', instruction: `Calculate ${expression} and leave the result displayed.`,
  checker: { result },
});
const paint = (id, width, height) => ({
  id, app: 'paint',
  instruction: `Resize the white image to ${width} pixels wide and ${height} pixels tall. Keep it white and save the already open PNG in place.`,
  fixture: { width: 160, height: 120 }, checker: { width, height, color: '#ffffff' },
});
const note = (id, ...args) => text(id, 'notepad', ...args);
const word = (id, ...args) => text(id, 'wordpad', ...args);

const development = [
  note('n-replace', 'Old draft', 'Meeting moved to Tuesday', 'Replace all text with "Meeting moved to Tuesday".'),
  note('n-append', 'Apples\nPears', 'Apples\nPears\nPlums', 'Add a third line containing "Plums".'),
  note('n-delete', 'Keep\nDelete this line\nEnd', 'Keep\nEnd', 'Delete the middle line.'),
  note('n-insert', 'Desk\nLamp', 'Inventory\nDesk\nLamp', 'Add "Inventory" on a new first line.'),
  calc('c-add', '318 + 274', 592),
  calc('c-multiply', '17 × 23', 391),
  calc('c-decimal', '3.75 + 1.6', 5.35),
  calc('c-divide', '144 ÷ 12', 12),
  paint('p-half', 80, 60),
  paint('p-double', 320, 240),
  paint('p-wide', 200, 120),
  word('w-replace', 'Initial text', 'Delivery confirmed', 'Replace all text with "Delivery confirmed".'),
  word('w-append', 'Red\nBlue', 'Red\nBlue\nGreen', 'Add a third line containing "Green".'),
  word('w-delete', 'First\nRemove me\nLast', 'First\nLast', 'Delete the middle line.'),
  word('w-insert', 'North\nEast', 'Directions\nNorth\nEast', 'Add "Directions" on a new first line.'),
];

const heldOut = [
  note('n-held-replace', 'Temporary note', 'Room 204 is reserved', 'Replace all text with "Room 204 is reserved".'),
  note('n-held-append', 'Copper\nZinc', 'Copper\nZinc\nTin', 'Add a third line containing "Tin".'),
  note('n-held-delete', 'Alpha\nRemove Beta\nGamma', 'Alpha\nGamma', 'Delete the middle line.'),
  note('n-held-insert', 'Bus\nTrain', 'Travel\nBus\nTrain', 'Add "Travel" on a new first line.'),
  calc('c-held-subtract', '702 − 469', 233),
  calc('c-held-multiply', '19 × 34', 646),
  calc('c-held-decimal', '9.25 − 3.8', 5.45),
  calc('c-held-divide', '225 ÷ 15', 15),
  paint('p-held-three-quarter', 120, 90),
  paint('p-held-three-halves', 240, 180),
  paint('p-held-tall', 160, 180),
  word('w-held-replace', 'Previous status', 'Order ready for pickup', 'Replace all text with "Order ready for pickup".'),
  word('w-held-append', 'Lime\nLemon', 'Lime\nLemon\nOrange', 'Add a third line containing "Orange".'),
  word('w-held-delete', 'Header\nDiscard\nFooter', 'Header\nFooter', 'Delete the middle line.'),
  word('w-held-insert', 'Screws\nNails', 'Hardware\nScrews\nNails', 'Add "Hardware" on a new first line.'),
];

const rank = task => createHash('sha256').update(seed + ':' + task.id).digest('hex');
const tasks = [development, heldOut].flatMap((split, index) =>
  split.sort((a, b) => rank(a).localeCompare(rank(b))).map(task => ({
    ...task, split: index === 0 ? 'development' : 'held-out',
  })));
if (tasks.length !== 30 || new Set(tasks.map(task => task.id)).size !== 30 ||
    tasks.some(task => !inventory.launchEntries[task.app])) throw Error('Invalid Windows task set.');
writeFileSync(new URL('sample.json', import.meta.url), JSON.stringify({
  seed, inventory: 'windows-inventory.json', steps: 12,
  models: ['claude-opus-5-5', 'gpt-6.2-sol', 'gpt-6-luna'],
  modes: ['tree', 'hybrid', 'screen'], tasks,
}, null, 2) + '\n');
