import { mkdir } from 'node:fs/promises';
import Ajv from 'ajv';
import { agentClaim, resultForReceipt } from './reliability/outcome.mjs';

const ajv = new Ajv({ strict: false });

function reply(value, isError = false, images = []) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }, ...images],
    ...(isError && { isError }) };
}

export function episodeBatch({ episodes, worker, prepare, record, evaluate, tools, signal,
  clock = Date.now, limitMs, maxToolCalls, clockAfterReset = false, skipSetupErrors = false, capture = false,
  inferBudgetAtLimit = false }) {
  const schemas = new Map(tools.map(({ name, inputSchema }) => [
    name, ajv.compile({ ...inputSchema, required: inputSchema.required?.filter(key => key !== 'sessionId') }),
  ]));
  let index = 0, complete = 0, active, failure, pending = Promise.resolve();

  function serialize(operation) {
    const next = pending.then(operation);
    pending = next.catch(error => { failure ??= error; });
    return next;
  }

  function save(episode, data, claim = null) {
    return record(episode, { ...data, ...resultForReceipt(data, claim) });
  }

  async function submit(at, { answer, status, reason } = {}) {
    const episode = active;
    active = undefined;
    clearTimeout(episode.timer);
    const cutoff = Math.min(at, episode.deadline);
    const taskMs = cutoff - episode.startedAt;
    const timedOut = at >= episode.deadline;
    const exhausted = episode.budgetRefused || inferBudgetAtLimit && episode.toolCalls >= maxToolCalls;
    const claim = timedOut ? { status: 'timeout', reason: 'Episode time limit reached.' } :
      !status && exhausted ? { status: 'budget', reason: 'Tool call limit reached.' } :
      agentClaim(answer, { status, reason });
    let result;
    try {
      const metadata = await worker.request('submit', { cutoff, timedOut });
      result = await evaluate(metadata, taskMs, answer, episode);
    } catch (error) {
      await save(episode, { score: null, answer, taskMs, toolCalls: episode.toolCalls,
        outcome: 'checker_error', evaluation: { error: error.message } }, claim);
      complete++;
      return { score: null, error: error.message };
    }
    const { score, evaluation } = result;
    await save(episode, {
      score, answer, evaluation, taskMs, toolCalls: episode.toolCalls,
      outcome: timedOut ? 'timeout' : claim.status === 'budget' ? 'budget' : 'submitted',
    }, claim);
    complete++;
    return score === null ? { score, error: evaluation.error } : { score };
  }

  async function next() {
    if (active) return reply('Call bench_submit before starting another episode.', true);
    if (index === episodes.length) return reply('Batch complete. Give a short final response and exit.');
    const episode = { ...episodes[index] };
    await prepare();
    signal.throwIfAborted();
    await mkdir(episode.path, { recursive: true });
    episode.cacheBefore = await episode.readCache();
    const startClock = () => {
      episode.startedAt = clock();
      episode.deadline = episode.startedAt + limitMs;
    };
    if (!clockAfterReset) startClock();
    episode.toolCalls = 0;
    if (capture) episode.exchanges = [];
    episode.timeout = new AbortController();
    let initial;
    try {
      initial = await worker.request('next', {
        directory: episode.directory, task: episode.task, seed: episode.seed, deadline: episode.deadline,
      });
    } catch (error) {
      if (capture || skipSetupErrors && !signal.aborted) {
        await save(episode, { score: null, outcome: 'setup_error', evaluation: { error: error.message } });
      }
      if (!skipSetupErrors || signal.aborted) throw error;
      index++;
      complete++;
      return reply({ error: error.message, next: 'Call bench_next for another episode.' }, true);
    }
    if (clockAfterReset) startClock();
    const { instruction, view } = initial;
    active = episode;
    index++;
    episode.timer = setTimeout(() => {
      episode.timeout.abort();
      void serialize(async () => {
        if (active === episode && !signal.aborted) await submit(episode.deadline);
      }).catch(() => {});
    }, Math.max(0, episode.deadline - clock()));
    const observation = reply({ instruction, view: view.content ? view.content.map(part => part.text).join('\n') : view,
      ...(initial.skills?.length && { skills: initial.skills }) }, false, initial.images);
    if (capture) episode.initial = observation;
    return observation;
  }

  async function call(name, args, at) {
    signal.throwIfAborted();
    if (failure) throw failure;
    if (active && at >= active.deadline) await submit(active.deadline);
    const episode = active;
    const valid = schemas.get(name)?.(args);
    if (valid && name === 'bench_next' && !episode) return next();
    if (valid && name === 'bench_submit' && episode) return reply(await submit(at, args));
    let response;
    let executed = false;
    try {
      if (!valid) response = reply('Use a benchmark tool and arguments that match its schema.', true);
      else if (!episode) response = reply('Call bench_next to start the next episode.', true);
      else if (name === 'bench_next') response = reply('Call bench_submit before starting another episode.', true);
      else if (episode.toolCalls >= maxToolCalls) {
        episode.budgetRefused = true;
        response = reply('The tool call limit was reached. Call bench_submit with status "budget".', true);
      }
      else {
        executed = true;
        episode.toolCalls++;
        response = await worker.request('call', { name, arguments: args, at, deadline: episode.deadline });
      }
    } catch (error) {
      response = reply(error.message, true);
      throw error;
    } finally {
      episode?.exchanges?.push({ name, arguments: args, at, executed, response });
    }
    return response;
  }

  return {
    invoke({ name, arguments: args = {} }) {
      const at = clock();
      // Capture submission time before waiting for earlier tool calls.
      return serialize(() => call(name, args, at)).catch(error => reply(error.message, true));
    },
    get complete() { return complete; },
    get failure() { return failure; },
    get episodeSignal() { return active?.timeout.signal; },
    async close() {
      await pending;
      const episode = active;
      active = undefined;
      if (episode) clearTimeout(episode.timer);
      try {
        if (capture && episode) {
          await save(episode, { score: null, outcome: 'abandoned', toolCalls: episode.toolCalls,
            evaluation: { error: failure?.message ?? signal.reason?.message ?? 'The model exited before grading the episode.' } });
        }
      } finally {
        if (worker.available()) await worker.request('discard');
      }
    },
  };
}
