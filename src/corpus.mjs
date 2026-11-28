import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { measured, pause } from './timing.mjs';

const boards = {
  greenhouse: ['stripe', 'figma', 'airbnb', 'cloudflare', 'datadog', 'mongodb', 'okta', 'reddit', 'robinhood', 'waymo', 'affirm', 'doordash', 'instacart', 'chime', 'plaid'],
  lever: ['wealthfront', 'appian', 'palantir', 'shieldai', 'anduril', 'zoox', 'cmgx', 'Flex', 'catena-clearing', 'ro', 'sep', 'infinit', 'vercel', 'netflix', 'khanacademy', 'grammarly', 'fivetran', 'twitch', 'klink', 'bluesky', 'highspot'],
  ashby: ['notion', 'openai', 'anthropic', 'ramp', 'linear', 'retool', 'mercury', 'cursor', 'modal', 'deel', 'cohere', 'elevenlabs', 'perplexity', 'zapier', 'webflow', 'clickhouse', 'togetherai'],
};
const f4 = process.argv.includes('--f4');
const count = f4 ? { greenhouse: 10, lever: 10, ashby: 10 } : { greenhouse: 9, lever: 8, ashby: 8 };
const evidenceDir = f4 ? 'research/evidence/f4' : 'research/evidence/f2';
const previous = JSON.parse(await readFile('fixtures/corpus.json', 'utf8'));
const f1Loads = (await readFile('research/evidence/load-budget.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const f2Loads = await readFile('research/evidence/f2/load-budget.jsonl', 'utf8').then(body =>
  body.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
const postingId = url => new URL(url).searchParams.get('token') ?? url.match(/(?:\d{5,}|[0-9a-f]{8}-[0-9a-f-]{27})(?=\/|$)/i)?.[0];
const f2Corpus = f4 ? JSON.parse(await readFile('fixtures/corpus-f2.json', 'utf8')) : [];
const used = new Set([...previous, ...f1Loads, ...f2Loads, ...f2Corpus].map(entry => postingId(entry.url)).filter(Boolean));
const discoveries = [];
const groups = [];

async function sample(family, board) {
  const company = board;
  const endpoints = {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${company}/jobs`,
    lever: `https://api.lever.co/v0/postings/${company}?mode=json&limit=20`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${company}`,
  };
  const endpoint = endpoints[family];
  let status;
  let entry;
  let error;
  const timing = await measured(async () => {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
      status = response.status;
      if (!response.ok) return;
      const body = await response.json();
      const english = row => !row.language || row.language === 'en';
      const title = row => row.title ?? row.text;
      const pick = rows => rows.find(row => english(row) && /engineer|software|product|analyst/i.test(title(row))) ?? rows.find(english);
      const rows = (body.jobs ?? body).filter(row => !used.has(String(row.id ?? postingId(row.applyUrl))));
      const row = pick(rows);
      if (!row) return;
      const url = family === 'greenhouse' ? `https://job-boards.greenhouse.io/embed/job_app?for=${company}&token=${row.id}` : row.applyUrl;
      if (!url || url.includes('undefined')) return;
      entry = { id: `${family}-${company}`, family, company, title: title(row), url, endpoint };
    } catch (err) { error = String(err); }
  });
  discoveries.push({ family, company, endpoint, status, entry, error, timing: timing.timing });
  return entry;
}

for (const [family, candidates] of Object.entries(boards)) {
  const group = [];
  for (const board of candidates) {
    const entry = await sample(family, board);
    if (entry) group.push(entry);
    if (group.length === count[family]) break;
    await pause(450);
  }
  groups.push(group);
}

const extras = previous.filter(entry => ['custom', 'offline'].includes(entry.family));
groups.push(extras);
const corpus = Array.from({ length: Math.max(...groups.map(group => group.length)) },
  (_, index) => groups.map(group => group[index]).filter(Boolean)).flat();
await mkdir(evidenceDir, { recursive: true });
await writeFile(`fixtures/corpus-${f4 ? 'f4' : 'f2'}.json`, JSON.stringify(corpus, null, 2) + '\n');
await writeFile(evidenceDir + '/discovery.json', JSON.stringify(discoveries, null, 2) + '\n');
console.log(Object.fromEntries(groups.map(group => [group[0]?.family, group.length])));
