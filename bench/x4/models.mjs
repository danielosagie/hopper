import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const codexBenchmarkHome = join(homedir(), '.codex-bench');

export const luna = 'gpt-6-luna';
export const opus = 'claude-opus-5-5';
export const sol = 'gpt-6.2-sol';

function jsonProcess(command, args, options) {
  const child = spawn(command, args, { ...options, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const kill = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  };
  let stderr = '';
  let failure;
  let receive;
  let serverRequest;
  child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-2000); });
  let rejectPending;
  const fail = error => {
    failure ??= error;
    rejectPending?.(failure);
  };
  child.on('error', fail);
  child.stdin.on('error', fail);
  const done = new Promise(resolve => child.once('close', (code, signal) => {
    fail(Error(command + ' exited ' + (code ?? signal) + '. ' + stderr.trim()));
    resolve();
  }));
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    try {
      const event = JSON.parse(line);
      if (event.method && event.id !== undefined) {
        void Promise.resolve().then(() => serverRequest?.(event)).then(result => {
          const reply = result === undefined
            ? { error: { code: -32601, message: 'Only the advertised benchmark tools are available.' } } : { result };
          if (!failure) write({ id: event.id, ...reply });
        }).catch(error => {
          if (!failure) write({ id: event.id, error: { code: -32000, message: error.message } });
        });
      } else {
        receive?.(event);
      }
    } catch (error) { fail(error); }
  });
  function write(value) {
    if (failure) throw failure;
    child.stdin.write(JSON.stringify(value) + '\n');
  }
  return {
    write,
    handleServerRequests(handler) { serverRequest = handler; },
    async exchange(value, accept, signal) {
      signal.throwIfAborted();
      if (failure) throw failure;
      if (receive) throw Error('A model request is already in progress.');
      const abort = () => {
        kill();
        fail(signal.reason);
      };
      try {
        return await new Promise((resolve, reject) => {
          rejectPending = reject;
          receive = event => {
            const accepted = accept(event);
            if (accepted !== undefined) resolve(accepted);
          };
          signal.addEventListener('abort', abort, { once: true });
          write(value);
        });
      } finally {
        signal.removeEventListener('abort', abort);
        receive = rejectPending = undefined;
      }
    },
    async close() {
      kill();
      await done;
    },
  };
}

function codex(env, cwd) {
  const wire = jsonProcess('codex', [
    'app-server', '--listen', 'stdio://',
    '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'apps', '--disable', 'plugins',
    '-c', 'web_search="disabled"', '-c', 'mcp_servers={}', '-c', 'model_reasoning_effort="low"',
  ], { env, cwd });
  let id = 0;
  async function rpc(method, params, signal) {
    const request = { id: ++id, method, params };
    let response;
    try { response = await wire.exchange(request, event => event.id === request.id ? event : undefined, signal); }
    catch (error) { throw Error(method + ': ' + error.message, { cause: error }); }
    if (response.error) throw Error(method + ' failed: ' + response.error.message);
    return response.result;
  }
  return {
    async initialize(signal) {
      await rpc('initialize', { clientInfo: { name: 'hopper-remote-bench', version: '1' },
        capabilities: { experimentalApi: true } }, signal);
      wire.write({ method: 'initialized' });
    },
    async session(model, instructions, signal, bridge) {
      const serviceTier = model === sol ? 'ultrafast' : null;
      const started = await rpc('thread/start', { model, cwd, ephemeral: true, approvalPolicy: 'never',
        sandbox: 'read-only', baseInstructions: instructions, serviceTier,
        ...(bridge && { dynamicTools: bridge.tools.map(tool => ({ ...tool, type: 'function' })) }) }, signal);
      const actualTier = started.serviceTier ?? null;
      const expectedTier = serviceTier ?? 'standard';
      const tierMatches = serviceTier ? actualTier === serviceTier :
        [null, 'default', 'standard'].includes(actualTier);
      if (started.model !== model || !tierMatches) {
        throw Error('Codex requested ' + model + ' at ' + expectedTier +
          ', received ' + started.model + ' at ' + (actualTier ?? 'default') + '.');
      }
      const threadId = started.thread.id;
      const toolNames = new Set(bridge?.tools.map(tool => tool.name));
      return {
        model: started.model, serviceTier: actualTier,
        async ask(text, images) {
          const request = { id: ++id, method: 'turn/start', params: { threadId, effort: 'low', input: [
            { type: 'text', text, text_elements: [] },
            ...images.map(part => ({ type: 'image', url: 'data:' + part.mimeType + ';base64,' + part.data })),
          ] } };
          let answer, turnId, externalTool, turnLimit = false;
          let actionQueue = Promise.resolve();
          const usage = new Map();
          function interrupt() {
            if (turnLimit || !turnId || signal.aborted) return;
            turnLimit = true;
            wire.write({ id: ++id, method: 'turn/interrupt', params: { threadId, turnId } });
          }
          wire.handleServerRequests(async ({ method, params }) => {
            if (!bridge || method !== 'item/tool/call' || params?.threadId !== threadId ||
                !toolNames.has(params.tool)) return;
            if (turnLimit || usage.size >= bridge.remaining()) {
              interrupt();
              return { success: false, contentItems: [{ type: 'inputText', text: 'The benchmark turn limit was reached.' }] };
            }
            const action = actionQueue.then(() => bridge.call({ name: params.tool, args: params.arguments ?? {} }));
            actionQueue = action.catch(() => {});
            const result = await action;
            const contentItems = [];
            if (result.text) contentItems.push({ type: 'inputText', text: result.text });
            for (const image of result.images) {
              contentItems.push({ type: 'inputImage', imageUrl: 'data:' + image.mimeType + ';base64,' + image.data });
            }
            return { success: !result.isError, contentItems };
          });
          let final;
          try {
            final = await wire.exchange(request, event => {
              if (event.id === request.id) {
                if (event.error) return { error: event.error.message };
                turnId = event.result.turn.id;
              }
              const { params } = event;
              if (params?.threadId !== threadId || turnId && params.turnId && params.turnId !== turnId) return;
              if (event.method === 'thread/tokenUsage/updated') {
                const { last, total } = params.tokenUsage;
                usage.set(total.totalTokens, last);
                if (bridge && usage.size > bridge.remaining()) interrupt();
              }
              if (event.method === 'item/completed') {
                const { item } = params;
                if (item.type === 'agentMessage') answer = item.text;
                const recognized = ['agentMessage', 'userMessage', 'reasoning', 'plan'].includes(item.type) ||
                  bridge && item.type === 'dynamicToolCall' && toolNames.has(item.tool) ||
                  item.type === 'mcpToolCall' && item.status === 'failed';
                if (!recognized) externalTool = [item.type, item.server, item.tool, item.status].filter(Boolean).join(' ');
              }
              if (event.method === 'turn/completed') return params.turn;
            }, signal);
          } catch (error) {
            throw Object.assign(Error('turn/start: ' + error.message, { cause: error }), { usage: [...usage.values()] });
          } finally {
            wire.handleServerRequests(undefined);
          }
          const receipts = [...usage.values()];
          if (turnLimit) return { answer: 'UNKNOWN. The benchmark turn limit was reached.', usage: receipts, modelCalls: receipts.length };
          if (final.status !== 'completed' || typeof answer !== 'string' || !receipts.length || externalTool) {
            throw Object.assign(Error(final.error?.message ?? final.error ??
              'Codex returned status ' + final.status + ', ' + receipts.length + ' usage receipts, ' +
              (typeof answer === 'string' ? 'an answer' : 'no answer') +
              (externalTool ? ', and an unexpected item ' + externalTool : '') + '.'), { usage: receipts });
          }
          return { answer, usage: receipts, modelCalls: receipts.length };
        },
        close: () => rpc('thread/unsubscribe', { threadId }, AbortSignal.timeout(5000)).catch(() => {}),
      };
    },
    close: wire.close,
  };
}

function claude(env, cwd, model, instructions, signal) {
  const installed = join(homedir(), '.local', 'bin', 'claude');
  const command = process.env.X4_CLAUDE ?? (existsSync(installed) ? installed : 'claude');
  const wire = jsonProcess(command, ['-p', '--model', model, '--effort', 'low', '--tools', '',
    '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--no-session-persistence', '--system-prompt', instructions, '--input-format', 'stream-json',
    '--output-format', 'stream-json', '--verbose'], { env: { ...env, CLAUDE_CONFIG_DIR: join(homedir(), '.claude-bench') }, cwd });
  return {
    async ask(text, images) {
      const messages = new Set();
      const result = await wire.exchange({ type: 'user', message: { role: 'user', content: [
        { type: 'text', text },
        ...images.map(part => ({ type: 'image', source: { type: 'base64', media_type: part.mimeType, data: part.data } })),
      ] } }, event => {
        if (event.type === 'assistant' && event.message?.id && event.message.model === model) {
          messages.add(event.message.id);
        }
        if (event.type === 'result') return event;
      }, signal);
      const { usage } = result;
      if (result.is_error || messages.size !== 1 ||
          !result.modelUsage?.[model] || typeof result.result !== 'string') {
        throw Object.assign(Error('Claude did not return one turn with an Opus usage receipt.'), { usage });
      }
      return { answer: result.result, usage };
    },
    close: wire.close,
  };
}

export async function remoteClient() {
  const cwd = await mkdtemp(join(process.env.HOPPER_REMOTE_TMP ?? tmpdir(), 'hopper-remote-'));
  const codexHome = await mkdtemp(join(existsSync('/dev/shm') ? '/dev/shm' : cwd, 'x4-codex-'));
  // Share credentials and settings without scanning the shared home's conversation history.
  try {
    for (const file of ['auth.json', 'config.toml']) await symlink(join(codexBenchmarkHome, file), join(codexHome, file));
  } catch (error) {
    await rm(codexHome, { recursive: true, force: true });
    await rm(cwd, { recursive: true, force: true });
    throw error;
  }
  const env = { ...process.env, CODEX_HOME: codexHome, CODEX_SQLITE_HOME: codexHome,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' };
  for (const key of ['CODEX_THREAD_ID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_BASE_URL']) delete env[key];
  let app;
  async function openApp(signal) {
    if (app) return app;
    app = codex(env, cwd);
    try {
      await app.initialize(signal);
      return app;
    } catch (error) {
      await app.close();
      app = undefined;
      throw error;
    }
  }
  return {
    async prepare(name, signal) {
      if (name !== opus && !app) {
        await openApp(signal);
        return true;
      }
      return false;
    },
    async session(name, instructions, signal, bridge) {
      if (name === opus) return claude(env, cwd, name, instructions, signal);
      const current = await openApp(signal);
      let session;
      try {
        session = await current.session(name, instructions, signal, bridge);
      } catch (error) {
        await current.close();
        app = undefined;
        throw error;
      }
      return {
        model: session.model, serviceTier: session.serviceTier,
        async ask(...args) {
          try { return await session.ask(...args); }
          catch (error) {
            if (signal.aborted) {
              await current.close();
              app = undefined;
            }
            throw error;
          }
        },
        close: () => signal.aborted ? Promise.resolve() : session.close(),
      };
    },
    async close() {
      await app?.close();
      await rm(codexHome, { recursive: true, force: true });
      await rm(cwd, { recursive: true, force: true });
    },
  };
}
