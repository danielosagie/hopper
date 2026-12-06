import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import Ajv from 'ajv';
import { defaultDirectory } from '../server/config.mjs';
import { openStore } from '../server/store.mjs';
import { hopperEnv } from '../src/env.mjs';
import { agentTools, programTools, hopperToolCall, serveMcp } from './mcp.mjs';
import { modelSpec, runChatModel, runCliModel } from './agent-model.mjs';
import { connect, openService } from './runtime.mjs';

const validator = new Ajv({ strict: false });
const schemas = new Map(programTools.map(tool => [tool.name, validator.compile(tool.inputSchema)]));
const toolError = text => ({ isError: true, content: [{ type: 'text', text }] });

async function writeRunRecord(write) {
  for (let attempt = 0; ; attempt++) {
    try { return write(); }
    catch (error) {
      const code = error.errcode & 0xff;
      if ((code !== 5 && code !== 6) || attempt >= 2) throw error;
      // The browser service can be saving its own receipt in the trace worker.
      await delay(100 * (attempt + 1));
    }
  }
}

async function startMcp(path, tools, call) {
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    serveMcp(socket, socket, tools, call).catch(() => socket.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  return async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  };
}

export async function runAgentSession(model, prompt, { tools = agentTools, invoke, ...options }) {
  const workspace = await mkdtemp(join(tmpdir(), 'hopper-agent-'));
  const socket = join(workspace, 'mcp.sock');
  let closeMcp;
  try {
    closeMcp = await startMcp(socket, tools, invoke);
    options.start?.();
    return await runCliModel(model, prompt, { ...options, socket, cwd: workspace });
  } finally {
    await closeMcp?.();
    await rm(workspace, { recursive: true, force: true });
  }
}

export async function runAgent({ spec, task, url, directory, callTool, finish, dashboardUrl, maxSteps = 20, timeoutMs = 180000, signal, onReady }) {
  if (typeof task !== 'string' || !task.trim()) throw Error('Provide a quoted task.');
  if (url !== undefined) {
    const address = new URL(url);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) {
      throw Error('Use an HTTP or HTTPS starting URL without credentials.');
    }
  }
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 100) throw Error('Set the step limit between 1 and 100.');
  const model = modelSpec(spec);
  const providerSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  const host = url ? new URL(url).hostname : 'Agent';
  const id = randomUUID();
  const start = performance.now();
  const startedAt = new Date().toISOString();
  const store = openStore(directory, { migrate: false, recover: false });
  const dashboard = dashboardUrl && dashboardUrl + '/#runs/' + id;
  let sequence = 0, toolCalls = 0, exceeded = false, waitingForApproval = false, startupMs = null, providerStarted;
  let pending = Promise.resolve();
  let sessionId;
  let completion;
  const step = entry => {
    const number = ++sequence;
    return writeRunRecord(() => store.step(id, number, { actions: [], ...entry }));
  };
  const ready = () => {
    if (startupMs !== null) return;
    startupMs = performance.now() - providerStarted;
    onReady?.();
  };
  async function call({ name, arguments: input = {} } = {}) {
    if (providerSignal.aborted) return toolError('The agent time limit expired.');
    if (waitingForApproval) return toolError('An approval is pending. End the agent run and report the approval.');
    if (toolCalls >= maxSteps) {
      exceeded = true;
      return toolError('The tool call limit was reached. End the agent run.');
    }
    toolCalls++;
    const began = performance.now();
    const validate = schemas.get(name);
    let args = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : input;
    if (args && typeof args === 'object' && !Array.isArray(args) && !args.url && !args.sessionId && !args.sources) {
      if (sessionId) args.sessionId = sessionId;
      else if (url && ['hopper_snapshot', 'hopper_see', 'hopper_code', 'hopper_execute', 'hopper_screenshot', 'hopper_run', 'hopper_extract'].includes(name)) args.url = url;
    }
    if (!validate?.(args)) args = undefined;
    let result;
    if (!args) result = toolError('Use a Hopper tool and pass arguments that match its schema.');
    if (args) {
      try {
        result = await callTool({ name, arguments: args });
        for (const part of result.content ?? []) {
          if (part.type !== 'text') continue;
          if (name === 'hopper_see' && !result.isError) {
            const ids = [...part.text.matchAll(/(?:^|\n)Session ([0-9a-f-]{36})(?=\n|$)/g)];
            sessionId = ids.at(-1)?.[1] ?? sessionId;
          }
          try {
            const info = JSON.parse(part.text);
            sessionId = info.sessionId || info.data?.sessionId || sessionId;
            waitingForApproval ||= info.error?.code === 'action_approval' ||
              info.needs?.some?.(need => need?.kind === 'action_approval') === true;
            if (['hopper_done', 'hopper_finish'].includes(name) && info.claim) completion = info;
            if (name === 'hopper_execute') {
              for (const proof of info.proof ?? []) {
                if (proof.op === 'done') completion = proof;
                else if (!['read', 'wait_for', 'execute'].includes(proof.op)) completion = undefined;
              }
            }
          } catch {}
        }
      } catch (error) { result = toolError(error.message); }
    }
    await step({ phase: 'tool', timing: { ms: performance.now() - began }, tool: { name, args: args ?? input, ok: !result.isError,
      result: result.content?.map(part => part.type === 'image' ? { type: 'image', mimeType: part.mimeType } : part) } });
    return result;
  }
  const invoke = input => {
    const next = pending.then(() => call(input));
    pending = next.catch(() => {});
    return next;
  };

  let error, result, evaluation, evaluationError;
  try {
    await writeRunRecord(() => store.create({ id, host, kind: 'agent', startedAt, url }));
    const prompt = [task, url && 'Starting URL: ' + url].filter(Boolean).join('\n');
    const common = { invoke, step, maxSteps, signal: providerSignal, ready, tools: programTools, benchmarkMcpStartupSeconds: 60 };
    try {
      if (['codex', 'claude'].includes(model.provider)) {
        result = await runAgentSession(model, prompt, { ...common, start: () => { providerStarted = performance.now(); } });
      } else {
        providerStarted = performance.now();
        result = await runChatModel(model, prompt, common);
      }
    } catch (failure) { error = failure.message; }
    const providerMs = providerStarted === undefined ? null : performance.now() - providerStarted;
    await pending;
    try { evaluation = await finish?.(); }
    catch (failure) { evaluationError = failure.message; }
    const totalMs = performance.now() - start;
    const taskMs = providerMs == null ? null : Math.max(0, providerMs - (startupMs ?? 0));
    const summary = { model: spec, task, answer: result?.answer ?? '', toolCalls, steps: sequence,
      modelCalls: result?.modelCalls ?? null, startupMs, taskMs, totalMs, tokens: result?.tokens ?? {},
      costUsd: result?.costUsd ?? null, ...(completion && { completion }), ...(evaluation !== undefined && { evaluation }),
      ...(evaluationError && { evaluationError }), ...(error && { error }) };
    const status = error || evaluationError ? 'failed' : waitingForApproval ? 'approval' :
      result?.limited || exceeded ? 'limited' : toolCalls === 0 || completion?.status === 'unknown' ? 'unknown' : 'completed';
    await writeRunRecord(() => store.save(id, { host, status, totalMs,
      metadata: { url, goal: task, model: spec }, trace: { url, goal: task, agent: summary } }));
    return { id, dashboard, status, ...summary };
  } finally {
    store.close();
  }
}

export async function runAgentCommand(values) {
  modelSpec(values.model);
  if (!values.task?.trim()) throw Error('Provide a quoted task.');
  const directory = await defaultDirectory();
  let endpoint = values.offline ? undefined : hopperEnv('HOPPER_URL');
  if (endpoint && values.headed) throw Error('--headed requires Hopper to start its own browser.');
  const controller = new AbortController();
  const stop = () => controller.abort(Error('The agent run was interrupted.'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let service, connected;
  const opened = new Set();
  try {
    if (!endpoint) {
      service = await openService({ directory, port: 0 }, { offline: values.offline, headed: values.headed });
      endpoint = service.url;
    }
    const callTool = hopperToolCall(() => connected ??= connect(endpoint, service?.tokenPath), () => endpoint,
      (verb, args, result) => {
        if (args.url && !args.sessionId && result.data?.sessionId && verb !== 'extract') opened.add(result.data.sessionId);
      });
    return await runAgent({ spec: values.model, task: values.task, url: values.url, directory, callTool,
      dashboardUrl: service ? undefined : endpoint, signal: controller.signal });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    if (opened.size) {
      const { api } = await connected;
      await Promise.allSettled([...opened].map(id => api.close(id)));
    }
    await service?.close();
  }
}
