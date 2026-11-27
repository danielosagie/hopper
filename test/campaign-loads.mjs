import { appendFile, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { documentKey } from '../server/task-boards.mjs';

export async function campaignLoads(ledger) {
  const events = new Map();
  const roots = ['evidence', 'hosted/evidence', '../fc-extsafe/evidence', '../fc-service/evidence'];
  for (const root of roots) {
    const files = await readdir(root, { recursive: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const file of files.filter(name => name.endsWith('load-budget.jsonl'))) {
      const rows = (await readFile(join(root, file), 'utf8')).trim().split('\n').filter(Boolean);
      for (const line of rows) {
        const { url, load } = JSON.parse(line);
        if (!URL.canParse(url)) continue;
        const key = documentKey(url);
        if (!events.has(key)) events.set(key, new Map());
        events.get(key).set(line, load ?? 0);
      }
    }
  }
  const used = new Map([...events].map(([key, rows]) => [key, Math.max(rows.size, ...rows.values())]));
  return {
    used: url => used.get(documentKey(url)) ?? 0,
    async reserve(url, { fresh = false, ...fields } = {}) {
      const key = documentKey(url);
      const previous = used.get(key) ?? 0;
      if (previous >= 3 || fresh && previous) throw Error('Campaign document already reserved at ' + key);
      const load = previous + 1;
      used.set(key, load);
      await appendFile(ledger, JSON.stringify({ url, ...fields, load, at: new Date().toISOString() }) + '\n');
      return { load };
    },
  };
}
