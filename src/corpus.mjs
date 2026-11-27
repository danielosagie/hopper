import { writeFile } from 'node:fs/promises';
import { measured, pause } from './timing.mjs';

const boards = {
  greenhouse: ['stripe', 'figma', 'airbnb', 'cloudflare', 'datadog', 'mongodb', 'okta', 'reddit', 'robinhood', 'waymo', 'affirm'],
  lever: ['wealthfront', 'appian', 'palantir', 'shieldai', 'anduril', 'zoox', 'cmgx', 'Flex', 'catena-clearing', 'ro', 'sep', 'infinit', 'vercel', 'netflix', 'khanacademy', 'grammarly', 'fivetran'],
  ashby: ['notion', 'openai', 'anthropic', 'ramp', 'linear', 'retool', 'mercury', 'cursor', 'modal', 'deel'],
  workday: [
    ['nvidia', 'wd5', 'NVIDIAExternalCareerSite'], ['adobe', 'wd5', 'external_experienced'],
    ['salesforce', 'wd12', 'External_Career_Site'], ['autodesk', 'wd1', 'Ext'],
    ['workday', 'wd5', 'Workday'], ['mastercard', 'wd1', 'CorporateCareers'],
    ['walmart', 'wd5', 'WalmartExternal'], ['target', 'wd5', 'targetcareers'],
    ['intel', 'wd1', 'External'], ['disney', 'wd5', 'disneycareer'], ['capitalone', 'wd12', 'Capital_One'],
    ['cvshealth', 'wd1', 'CVS_Health_Careers'], ['unilever', 'wd3', 'Unilever_Experienced_Professionals'],
    ['gevernova', 'wd5', 'GEV_ExternalSite'], ['jll', 'wd1', 'jllcareers'],
  ],
};
const count = { greenhouse: 8, lever: 6, ashby: 6, workday: 5 };
const discoveries = [];
const groups = [];

async function sample(family, board) {
  const company = Array.isArray(board) ? board[0] : board;
  const site = Array.isArray(board) ? board[2] : null;
  const base = 'https://' + (Array.isArray(board) ? `${company}.${board[1]}.myworkdayjobs.com` : '');
  const endpoints = {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${company}/jobs`,
    lever: `https://api.lever.co/v0/postings/${company}?mode=json&limit=20`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${company}`,
    workday: `${base}/wday/cxs/${company}/${site}/jobs`,
  };
  const endpoint = endpoints[family];
  const opts = family === 'workday' ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ limit: 10, offset: 0, searchText: '', appliedFacets: {} }),
  } : {};
  let status;
  let entry;
  let error;
  const timing = await measured(async () => {
    try {
      const response = await fetch(endpoint, { ...opts, signal: AbortSignal.timeout(10000) });
      status = response.status;
      if (!response.ok) return;
      const body = await response.json();
      const english = row => !row.language || row.language === 'en';
      const title = row => row.title ?? row.text;
      const pick = rows => rows.find(row => english(row) && /engineer|software|product|analyst/i.test(title(row))) ?? rows.find(english);
      const row = pick(body.jobs ?? body.jobPostings ?? body);
      if (!row) return;
      const url = family === 'greenhouse' ? `https://job-boards.greenhouse.io/${company}/jobs/${row.id}`
        : family === 'workday' ? `${base}/en-US/${site}${row.externalPath}`
        : row.applyUrl;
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

const extras = [
  { id: 'custom-select2', family: 'custom', company: 'Select2', title: 'Basic single select', url: 'https://select2.org/getting-started/basic-usage/' },
  { id: 'custom-jqueryui', family: 'custom', company: 'jQuery UI', title: 'Default datepicker', url: 'https://jqueryui.com/resources/demos/datepicker/default.html' },
  { id: 'custom-flatpickr', family: 'custom', company: 'flatpickr', title: 'Basic calendar', url: 'https://flatpickr.js.org/examples/' },
  { id: 'offline-facebook', family: 'offline', company: 'Facebook', title: 'C6 Marketplace replay', url: 'https://fixture.invalid/facebook', fixture: 'facebook.html' },
  { id: 'offline-poshmark', family: 'offline', company: 'Poshmark', title: 'Tray listing replay', url: 'https://fixture.invalid/poshmark', fixture: 'poshmark.html' },
];
groups.push(extras);
const corpus = Array.from({ length: Math.max(...groups.map(group => group.length)) },
  (_, index) => groups.map(group => group[index]).filter(Boolean)).flat();
await writeFile('fixtures/corpus.json', JSON.stringify(corpus, null, 2) + '\n');
await writeFile('evidence/discovery.json', JSON.stringify(discoveries, null, 2) + '\n');
console.log(Object.fromEntries(groups.map(group => [group[0]?.family, group.length])));
