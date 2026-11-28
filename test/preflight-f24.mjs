import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { scoreRoles } from '../server/task-ranking.mjs';
import { postingDetails } from '../server/task-postings.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { swapReady } from '../src/timing.mjs';
import { campaignLoads } from './campaign-loads.mjs';

const root = 'evidence/f24';
const lever = process.argv.includes('--lever');
const prefix = lever ? 'lever-preflight' : 'preflight';
const loadLedger = root + '/retry/' + prefix + '-load-budget.jsonl';
const campaign = await campaignLoads(loadLedger);
const read = async name => JSON.parse(await readFile(root + '/' + name + '.json', 'utf8'));
const input = await read('task');
const answerKey = await read('answer-key');
const questionKey = await read('question-key');
const slugs = process.argv.slice(2).filter(slug => slug !== '--lever');
if (!slugs.length || new Set(slugs).size !== slugs.length || slugs.some(slug => !/^[a-z\d-]+$/.test(slug))) {
  throw Error('Provide distinct job board tokens.');
}
const robots = robotsAdmission({ record: row => appendFile(root + '/retry/' + prefix + '-robots.jsonl', JSON.stringify(row) + '\n') });

const checked = [];
for (const slug of slugs) {
  const source = (lever ? 'https://jobs.lever.co/' : 'https://job-boards.greenhouse.io/') + slug;
  const feed = lever ? 'https://api.lever.co/v0/postings/' + slug + '?mode=json&limit=100' :
    'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs';
  const taskFeed = lever ? 'https://api.lever.co/v0/postings/' + slug + '?mode=json' : feed + '?content=true';
  const receipt = { source, feed };
  try {
    if (campaign.used(source) || campaign.used(taskFeed) || input.sources.includes(source)) throw Error('Prior board load');
    await swapReady();
    await robots(feed);
    await campaign.reserve(feed, { purpose: 'Count eligible roles before choosing a fresh board' });
    const response = await fetch(feed, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'FormCompiler' } });
    receipt.status = response.status;
    if (!response.ok) { await response.body?.cancel(); continue; }
    const roles = postingDetails(source, await response.json());
    const eligible = scoreRoles(roles, input.profile, input.criteria)
      .filter(role => role.eligible && !campaign.used(role.url) && (!role.applicationUrl || !campaign.used(role.applicationUrl)));
    receipt.roles = roles.length;
    receipt.eligible = eligible.length;
    receipt.hosted = eligible.filter(role => !role.applicationUrl).length;
  } catch (error) {
    receipt.error = error.message;
  } finally {
    checked.push(receipt);
    console.log(JSON.stringify(receipt));
    await appendFile(root + '/retry/' + prefix + '.jsonl', JSON.stringify(receipt) + '\n');
  }
  if (checked.filter(row => row.hosted >= 3).length >= (lever ? 8 : 15)) break;
}

const greenhouse = lever ? (await readFile(root + '/retry/preflight.jsonl', 'utf8')).trim().split('\n').map(JSON.parse) : [];
const sources = [...checked, ...greenhouse].filter(row => row.hosted >= 3).slice(0, 15).map(row => row.source);
if (sources.length !== 15) throw Error('Found ' + sources.length + ' fresh boards with at least three eligible hosted forms.');
const profile = { ...input.profile, first: 'Casey', last: 'Example', full: 'Casey Example', email: 'casey.f24@example.com',
  phone: '2125550151', linkedin: 'https://www.linkedin.com/in/casey-f24-example', github: 'https://github.com/casey-f24-example' };
for (const [name, value] of Object.entries({
  task: { ...input, profile, profileId: 'casey-example-f24', sources },
  'answer-key': { ...answerKey, profile },
  'question-key': { ...questionKey, facts: { ...questionKey.facts, linkedin: profile.linkedin } },
})) await writeFile(root + '/retry/' + name + '.json', JSON.stringify(value, null, 2) + '\n', { flag: lever ? 'w' : 'wx' });
