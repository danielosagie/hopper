import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const firstShardSteps = 2000;
const laterShardSteps = 1000;
const capBytes = 1024 ** 3;
const trainingPrompt = 'Use Hopper browser tools to complete the task. Inspect visible controls and use read-back to decide the next action. ' +
  'Return one JSON object with tool and args.';
const textOf = reply => reply?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n') ?? '';
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const line = value => JSON.stringify(value) + '\n';

export async function atomic(path, bytes) {
  const temporary = path + '.tmp-' + randomUUID();
  await writeFile(temporary, bytes);
  await rename(temporary, path);
}

export function trajectoryRows(receipt) {
  if (receipt.score !== 1) return [];
  const initial = parse(textOf(receipt.initial));
  if (typeof initial?.view !== 'string') throw Error('A verified receipt has no compiled initial view.');
  let view = initial.view, previousAction, previousReadBack, imageSeen = false;
  const rows = [];
  for (const [index, exchange] of receipt.exchanges.entries()) {
    const { name, arguments: input, executed, response } = exchange;
    const { sessionId, ...args } = input ?? {};
    const action = { tool: name, args };
    const readBack = textOf(response);
    const hasImage = response?.content?.some(part => part.type === 'image') ?? false;
    if (executed && name.startsWith('hopper_')) {
      rows.push({
        messages: [
          { role: 'system', content: trainingPrompt },
          { role: 'user', content: JSON.stringify({ instruction: initial.instruction, view, previousAction, previousReadBack }) },
          { role: 'assistant', content: JSON.stringify(action) },
        ],
        episodeId: receipt.episodeId, session: receipt.session, source: receipt.source,
        kind: receipt.kind, task: receipt.task, seed: receipt.seed, step: index + 1, score: receipt.score,
        outcome: receipt.outcome, readBack, toolError: response?.isError === true, imageSeen, hasImage,
      });
    }
    previousAction = action;
    previousReadBack = readBack;
    imageSeen ||= hasImage;
    if (response?.isError === true) continue;
    const result = parse(readBack);
    const nextView = name === 'hopper_see' ? readBack : result?.view ?? result?.data?.view;
    if (typeof nextView === 'string' && nextView) view = nextView;
  }
  return rows;
}

async function jsonl(path, allowTrailingPartial = false) {
  const text = await readFile(path, 'utf8');
  const lines = text.split('\n');
  const trailing = lines.pop();
  if (trailing && !allowTrailingPartial) throw Error('Incomplete JSONL file: ' + path);
  if (trailing && allowTrailingPartial) {
    // A session gets a unique filename, so recovery can discard its incomplete suffix.
    await atomic(path, lines.length ? lines.join('\n') + '\n' : '');
  }
  return { size: Buffer.byteLength(text), rows: lines.filter(Boolean).map(JSON.parse) };
}

function addCount(group, row, steps) {
  group.attempts++;
  group.steps += steps;
  if (row.score === null) group.unscored++;
  else {
    group.scored++;
    if (row.score === 1) group.passed++;
  }
}

const blankCounts = () => ({ attempts: 0, scored: 0, passed: 0, unscored: 0, steps: 0 });
const rate = ({ passed, scored }) => scored ? (100 * passed / scored).toFixed(1) + '%' : 'n/a';
const columns = row => `${row.passed} / ${row.scored} | ${rate(row)} | ${row.unscored} | ${row.steps}`;

function countTable(summary) {
  return [
    '| Source or kind | Passed / scored | Success | Unscored | Verified steps |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries(summary.sources).map(([source, row]) => `| ${source} | ${columns(row)} |`),
    ...Object.entries(summary.kinds).map(([kind, row]) => `| ${kind} | ${columns(row)} |`),
    `| **Total** | ${columns(summary.total)} |`,
  ].join('\n');
}

const instructions = `# Hopper teacher trajectories

Each line in a top-level \`shard-*.jsonl\` file is one decision from a checker-verified episode. MiniWoB++ uses Farama's pinned binary reward scorer. Synthetic browser and desktop-like fixtures compare saved UI state and check the exact answer when required. Published shards contain whole episodes and stay fixed. Use source, task and seed to group rows, and keep episodes together when splitting data.

- \`messages\` contains system, user and assistant messages with string content. The user message encodes the instruction, latest full compiled view, and previous tool call and read-back as JSON. After a diff, the latest full view and the read-back diff appear together. The assistant message encodes the Hopper tool and its arguments as JSON. The worker supplies the current session ID.
- \`episodeId\`, \`session\`, \`source\`, \`kind\`, \`task\`, \`seed\`, \`step\` identify the episode and call order. The step is the position in the recorded exchanges, so gaps can appear when the server rejected an invalid call.
- \`score\` and \`outcome\` give the final checker result and the episode exit. A score of 1 certifies the episode. Individual tool calls can still return errors.
- \`readBack\` is the text Hopper returned after that action. \`toolError\`, \`imageSeen\` and \`hasImage\` flag tool errors, prior image observations and current image observations. The receipt contains the image bytes, while the chat row carries text.
- \`receipts/\` contains the exact initial MCP reply, exchanges, final checker inputs and score for every attempt, including unscored runs. \`failures/\` contains failed and unscored episode receipts. \`sessions/\` contains one receipt per Sol launch and the batch's tool-call count. Codex reports total tokens for a completed session. Its JSON events do not expose the number of underlying model requests.
- The generator publishes \`SHARD1_READY\` once the first shard contains at least 2,000 verified steps. \`coverage.json\` gives counts and the published shard list. \`plan.json\` identifies the freeze and deterministic seed schedule.

## Coverage

`;

export async function openDataset(directory) {
  const paths = Object.fromEntries(['receipts', 'failures', 'sessions'].map(name => [name, join(directory, name)]));
  await Promise.all(Object.values(paths).map(path => mkdir(path, { recursive: true })));
  const seen = new Set(), published = new Set(), pending = [];
  const summary = {
    total: blankCounts(), sources: {}, kinds: {}, failures: {}, shards: [],
    sol: { sessions: 0, completedSessions: 0, toolCalls: 0, modelCalls: null, tokens: {}, errors: {} },
  };
  let byteCount = 0, pendingSteps = 0;
  for (const filename of (await readdir(directory)).filter(name => /^shard-\d+\.jsonl$/.test(name)).sort()) {
    const { rows, size } = await jsonl(join(directory, filename));
    byteCount += size;
    summary.shards.push({ filename, steps: rows.length });
    for (const row of rows) published.add(row.episodeId);
  }
  const markReady = async () => {
    if (summary.shards[0]?.steps < firstShardSteps || !summary.shards.length) return;
    await writeFile(join(directory, 'SHARD1_READY'), '', { flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  };

  function account(row) {
    const rows = trajectoryRows(row);
    const count = rows.length;
    addCount(summary.total, row, count);
    addCount(summary.sources[row.source] ??= blankCounts(), row, count);
    addCount(summary.kinds[row.source + '/' + row.kind] ??= blankCounts(), row, count);
    if (row.score === 1 && count && !published.has(row.episodeId)) {
      pending.push(rows);
      pendingSteps += count;
    }
    if (row.score !== null) seen.add(row.episodeId);
    if (row.score !== 1) {
      const reason = String(row.evaluation?.reason || row.outcome);
      const label = row.source + '/' + row.kind + ' / ' + reason;
      summary.failures[label] = (summary.failures[label] ?? 0) + 1;
    }
  }
  for (const filename of (await readdir(paths.receipts)).filter(name => name.endsWith('.jsonl')).sort()) {
    const { rows, size } = await jsonl(join(paths.receipts, filename), true);
    byteCount += size;
    const failures = rows.filter(row => row.score !== 1).map(line).join('');
    if (failures) await atomic(join(paths.failures, filename), failures);
    byteCount += Buffer.byteLength(failures);
    for (const row of rows) account(row);
  }

  function countSession(row) {
    const { sol } = summary;
    if (!row.finishedAt) return;
    sol.toolCalls += row.toolCalls;
    if (!row.error) sol.completedSessions++;
    if (row.error) sol.errors[row.error] = (sol.errors[row.error] ?? 0) + 1;
    for (const [key, value] of Object.entries(row.tokens ?? {})) sol.tokens[key] = (sol.tokens[key] ?? 0) + value;
  }
  for (const filename of (await readdir(paths.sessions)).filter(name => name.endsWith('.json'))) {
    const row = JSON.parse(await readFile(join(paths.sessions, filename), 'utf8'));
    summary.sol.sessions++;
    countSession(row);
  }

  let queue = Promise.resolve();
  function update(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  function reserve(bytes) {
    byteCount += Buffer.byteLength(bytes);
    if (byteCount > capBytes) throw Error('Teacher receipts and shards reached the 1 GiB data budget.');
  }

  async function publish(force = false) {
    const target = summary.shards.length ? laterShardSteps : firstShardSteps;
    if (!pendingSteps || (!force && pendingSteps < target)) return;
    const filename = 'shard-' + String(summary.shards.length + 1).padStart(4, '0') + '.jsonl';
    const sharded = [];
    let count = 0;
    while (pending.length && (force || count < target)) {
      const rows = pending.shift();
      sharded.push(rows);
      count += rows.length;
    }
    const bytes = sharded.flat().map(line).join('');
    try {
      reserve(bytes);
      await atomic(join(directory, filename), bytes);
    } catch (error) {
      pending.unshift(...sharded);
      throw error;
    }
    pendingSteps -= count;
    summary.shards.push({ filename, steps: count });
    await markReady();
    console.log(JSON.stringify({ event: 'shard', filename, steps: count }));
  }

  async function snapshot() {
    const status = { ...summary, pendingSteps, updatedAt: new Date().toISOString() };
    await atomic(join(directory, 'coverage.json'), JSON.stringify(status, null, 2) + '\n');
    await atomic(join(directory, 'README.md'), instructions + countTable(summary) + '\n');
  }

  await markReady();
  await snapshot();
  return {
    seen,
    summary,
    record(row) {
      return update(async () => {
        const bytes = line(row);
        reserve(bytes);
        await appendFile(join(paths.receipts, row.session + '.jsonl'), bytes);
        if (row.score !== 1) {
          reserve(bytes);
          await appendFile(join(paths.failures, row.session + '.jsonl'), bytes);
        }
        account(row);
        if (pendingSteps >= (summary.shards.length ? laterShardSteps : firstShardSteps)) {
          await publish();
          await snapshot();
        }
      });
    },
    session(row) {
      return update(async () => {
        await atomic(join(paths.sessions, row.session + '.json'), JSON.stringify(row, null, 2) + '\n');
        if (row.finishedAt) {
          countSession(row);
          await snapshot();
        } else summary.sol.sessions++;
      });
    },
    finish(force = true) {
      return update(async () => {
        if (force) await publish(true);
        await snapshot();
      });
    },
  };
}

export function finalReport(summary, plan, { directory, reason, log }) {
  return `# Sol teacher data

Collection ended at ${new Date().toISOString()} (${reason}). The model was \`gpt-6.2-sol\` on ultrafast through the shared Hopper episode tools. [Run log](${log})

${countTable(summary)}

The table counts full checker passes among scored episodes. Verified steps are Hopper tool decisions in those episodes. [Coverage and shard receipts](${join(directory, 'coverage.json')})

## Sources and isolation

The MiniWoB++ source used the pinned Farama scorer and L1's training allowlist from freeze \`${plan.freeze}\`. The seeded synthetic fixtures included pickers, a wizard, a filterable register, date inputs, dependent dropdowns, modals, a virtual list, notifications and a file manager. The B4 desktop container was omitted under the campaign's 2 GB image-load cap. [Frozen training plan](${join(directory, 'plan.json')})

## Sol calls

- ${summary.sol.sessions} Codex sessions launched. ${summary.sol.completedSessions} completed their batches.
- ${summary.sol.toolCalls} observed model tool calls, including episode starts and submissions. The Codex JSON stream does not provide a count of upstream model requests.
- Input tokens ${summary.sol.tokens.input ?? 'unavailable'}, cached input tokens ${summary.sol.tokens.cachedInput ?? 'unavailable'}, and output tokens ${summary.sol.tokens.output ?? 'unavailable'} across sessions that reported usage. [Session receipts](${join(directory, 'sessions')})

## Failure receipts

${Object.entries(summary.failures).sort((a, b) => b[1] - a[1]).map(([label, count]) => `- ${label} (${count})`).join('\n') || 'No failed or unscored episodes were recorded.'}

[Failure traces and checker results](${join(directory, 'failures')})
`;
}
