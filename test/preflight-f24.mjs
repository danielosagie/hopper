import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { scoreRoles } from '../server/task-ranking.mjs';
import { postingDetails } from '../server/task-postings.mjs';
import { robotsAdmission, robotsUserAgent } from '../src/robots.mjs';
import { swapReady } from '../src/timing.mjs';
import { campaignLoads } from './campaign-loads.mjs';

const root = 'research/evidence/f24';
const lever = process.argv.includes('--lever');
const prefix = lever ? 'lever-preflight' : 'preflight';
const combined = process.argv.includes('--verified');
const destination = root + (combined ? '/verified' : '/retry');
await mkdir(destination, { recursive: true });
const loadLedger = destination + '/' + prefix + '-load-budget.jsonl';
const campaign = await campaignLoads(loadLedger);
const read = async name => JSON.parse(await readFile(root + '/' + name + '.json', 'utf8'));
const input = await read('task');
const answerKey = await read('answer-key');
const questionKey = await read('question-key');
const slugs = process.argv.slice(2).filter(slug => !['--lever', '--verified'].includes(slug));
const slugPattern = combined ? /^(?:lever|greenhouse):[a-z\d-]+$/ : /^[a-z\d-]+$/;
if (!slugs.length || new Set(slugs).size !== slugs.length || slugs.some(slug => !slugPattern.test(slug))) {
  throw Error('Provide distinct job board tokens.');
}
const robots = robotsAdmission({ record: row => appendFile(destination + '/' + prefix + '-robots.jsonl', JSON.stringify(row) + '\n') });

const checked = combined ? await readFile(destination + '/' + prefix + '.jsonl', 'utf8')
  .then(raw => raw.trim().split('\n').filter(Boolean).map(JSON.parse), error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }) : [];
const earlier = combined ? (await readFile(root + '/retry/preflight.jsonl', 'utf8')).trim().split('\n').map(JSON.parse) : [];
for (const candidate of slugs) {
  const [family, slug] = combined ? candidate.split(':') : [lever ? 'lever' : 'greenhouse', candidate];
  const isLever = family === 'lever';
  const source = (isLever ? 'https://jobs.lever.co/' : 'https://job-boards.greenhouse.io/') + slug;
  const feed = isLever ? 'https://api.lever.co/v0/postings/' + slug + '?mode=json&limit=100' :
    'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs';
  const taskFeed = isLever ? 'https://api.lever.co/v0/postings/' + slug + '?mode=json' : feed + '?content=true';
  if (checked.some(row => row.source === source)) continue;
  const receipt = { source, feed, family };
  const prior = earlier.find(row => row.source === source);
  try {
    if (campaign.used(source) || campaign.used(taskFeed) || input.sources.includes(source)) throw Error('Prior board load');
    if (prior?.hosted >= 3) Object.assign(receipt, prior, { reusedPreflight: true });
    else {
      await swapReady();
      await robots(feed);
      await campaign.reserve(feed, { purpose: 'Count eligible roles before choosing a fresh board' });
      const response = await fetch(feed, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': robotsUserAgent } });
      receipt.status = response.status;
      if (!response.ok) { await response.body?.cancel(); continue; }
      const roles = postingDetails(source, await response.json());
      const eligible = scoreRoles(roles, input.profile, input.criteria)
        .filter(role => role.eligible && !campaign.used(role.url) && (!role.applicationUrl || !campaign.used(role.applicationUrl)));
      receipt.roles = roles.length;
      receipt.eligible = eligible.length;
      receipt.hosted = eligible.filter(role => !role.applicationUrl).length;
    }
  } catch (error) {
    receipt.error = error.message;
  } finally {
    checked.push(receipt);
    console.log(JSON.stringify(receipt));
    await appendFile(destination + '/' + prefix + '.jsonl', JSON.stringify(receipt) + '\n');
  }
  if (checked.filter(row => row.hosted >= 3).length >= (lever ? 8 : 15)) break;
}

const greenhouse = lever ? (await readFile(root + '/retry/preflight.jsonl', 'utf8')).trim().split('\n').map(JSON.parse) : [];
const sources = [...checked, ...greenhouse].filter(row => row.hosted >= 3).slice(0, 15).map(row => row.source);
if (sources.length !== 15) throw Error('Found ' + sources.length + ' fresh boards with at least three eligible hosted forms.');
const profile = combined ? { ...input.profile, first: 'Jordan', last: 'Example', full: 'Jordan Example', email: 'jordan.f24@example.com',
  phone: '2125550165', linkedin: 'https://www.linkedin.com/in/jordan-f24-example', github: 'https://github.com/jordan-f24-example',
  preferredFirstName: 'Jordy' } : { ...input.profile, first: 'Casey', last: 'Example', full: 'Casey Example', email: 'casey.f24@example.com',
  phone: '2125550151', linkedin: 'https://www.linkedin.com/in/casey-f24-example', github: 'https://github.com/casey-f24-example' };
if (combined) {
  Object.assign(answerKey.standard, {
    'preferred first name': 'preferredFirstName', 'preferred given name': 'preferredFirstName',
    'preferred last name': null, 'most recent employer': 'company',
    'are you currently legally authorized to work in the united states for our company': 'authorized',
    'are you authorized to work in the united states without being sponsored': 'authorized',
    'are you currently authorized to work in the us for any employer': 'authorized',
  });
  answerKey.promptPatterns.unshift(['\\b(?:sponsor|sponsorship|authorized|authorised)\\b.*\\b(?:united states|us|u s)\\b.*\\b(?:greece|canada|mexico|france|united kingdom|uk)\\b', null]);
  questionKey.patterns['base-salary'] += '|^(?:what are your base salary expectations|what are you targeting in terms of a base salary)$';
  for (const source of ['posting-source', 'employer-source']) {
    questionKey.patterns[source] = questionKey.patterns[source].replaceAll('(?:first )?', '(?:first |initially )?');
    questionKey.facts[source] = 'LinkedIn';
  }
}
for (const [name, value] of Object.entries({
  task: { ...input, profile, profileId: combined ? 'jordan-example-f24' : 'casey-example-f24', sources },
  'answer-key': { ...answerKey, profile },
  'question-key': { ...questionKey, facts: { ...questionKey.facts, linkedin: profile.linkedin } },
})) await writeFile(destination + '/' + name + '.json', JSON.stringify(value, null, 2) + '\n', { flag: lever ? 'w' : 'wx' });
