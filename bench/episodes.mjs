import { mkdir } from 'node:fs/promises';
import Ajv from 'ajv';

const ajv = new Ajv({ strict: false });

function reply(value, isError = false, images = []) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }, ...images],
    ...(isError && { isError }) };
}

export function episodeBatch({ episodes, worker, prepare, record, evaluate, tools, signal,
  clock = Date.now, limitMs, maxToolCalls, clockAfterReset = false, skipSetupErrors = false }) {
  const schemas = new Map(tools.map(({ name, inputSchema }) => [
    name, ajv.compile({ ...inputSchema, required: inputSchema.required?.filter(key => key !== 'sessionId') }),
  ]));
  let index = 0, complete = 0, active, failure, pending = Promise.resolve();

  function serialize(operation) {
    const next = pending.then(operation);
    pending = next.catch(error => { failure ??= error; });
    return next;
  }

  async function submit(at, answer) {
    const episode = active;
    active = undefined;
    clearTimeout(episode.timer);
    const cutoff = Math.min(at, episode.deadline);
    const metadata = await worker.request('submit', { cutoff, timedOut: at >= episode.deadline });
    const taskMs = cutoff - episode.startedAt;
    const { score, evaluation } = await evaluate(metadata, taskMs);
    await record(episode, {
      score, answer, evaluation, taskMs, toolCalls: episode.toolCalls,
      outcome: at >= episode.deadline ? 'timeout' : 'submitted',
    });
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
    episode.timeout = new AbortController();
    let initial;
    try {
      initial = await worker.request('next', {
        directory: episode.directory, task: episode.task, seed: episode.seed, deadline: episode.deadline,
      });
    } catch (error) {
      if (!skipSetupErrors || signal.aborted) throw error;
      await record(episode, { score: null, outcome: 'setup_error', evaluation: { error: error.message } });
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
    return reply({ instruction, view: view.content ? view.content.map(part => part.text).join('\n') : view,
      ...(initial.skills?.length && { skills: initial.skills }) }, false, initial.images);
  }

  async function call(name, args, at) {
    signal.throwIfAborted();
    if (failure) throw failure;
    if (!schemas.get(name)?.(args)) return reply('Use a benchmark tool and arguments that match its schema.', true);
    if (active && at >= active.deadline) await submit(active.deadline);
    if (name === 'bench_next') return next();
    if (!active) return reply('Call bench_next to start the next episode.', true);
    if (name === 'bench_submit') return reply(await submit(at, args.answer));
    if (active.toolCalls >= maxToolCalls) return reply('The tool call limit was reached. Call bench_submit.', true);
    active.toolCalls++;
    return worker.request('call', { name, arguments: args, at, deadline: active.deadline });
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
      if (active) clearTimeout(active.timer);
      active = undefined;
      if (worker.available()) await worker.request('discard');
    },
  };
}
