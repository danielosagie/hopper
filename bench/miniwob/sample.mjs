import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const revision = 'd7bbc173878917316fb368cf4b5b59fb351bfdd7';
const seed = 'hopper-miniwob-2026-11-28';
const seeds = [231214, 671903, 4201589];
const strata = {
  click: [8, /^(click|choose-list|ascending-numbers|number-checkboxes)/],
  typing: [8, /^(enter-(?!date|time|password)|focus-text|form-sequence|copy-paste|text-editor|text-transform|unicode-test)/],
  manipulation: [7, /^(drag|draw|highlight-text|resize-textarea|use-(slider|spinner|colorwheel))/],
  dates: [5, /^(choose-date|enter-date|enter-time|daily-calendar|book-flight)/],
  search: [5, /^(search-engine|phone-book|use-autocomplete|navigate-tree|read-table)/],
  email: [8, /^email-inbox/],
  social: [3, /^social-media/],
  reasoning: [6, /^(bisect-angle|circle-center|count-|find-|grid-coordinate|odd-or-even|right-angle|simple-|visual-addition)/],
};
const checkout = process.argv[2];
if (!checkout || execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision) {
  throw Error('Use the pinned Farama MiniWoB++ checkout at ' + revision + '.');
}
const registrations = readFileSync(join(checkout, 'miniwob/registration.py'), 'utf8');
const official = [...registrations.matchAll(/id="miniwob\/([a-z0-9-]+)-v1"/g)].map(([, task]) => task);
const rank = task => createHash('sha256').update(seed + '/' + task).digest('hex');
const tasks = Object.entries(strata).flatMap(([type, [count, filter]]) => {
  const candidates = official.filter(task => filter.test(task));
  if (candidates.length < count) throw Error('Too few registered tasks for ' + type + '.');
  return candidates.sort((a, b) => rank(a).localeCompare(rank(b), 'en')).slice(0, count)
    .map(task => ({ task, type }));
});
console.log(JSON.stringify({ revision, seed, seeds, tasks }, null, 2));
