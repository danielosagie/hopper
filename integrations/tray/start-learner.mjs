import { execFile, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { hopperEnv } from '../../src/env.mjs';

const exec = promisify(execFile);
const pinHeader = '// fc-learner-sha: ';
// Cold bundle imports have taken about 20 seconds under Windows disk load.
export const FC_LEARNER_STARTUP_MS = 45_000;

export async function checkLearnerPin(bundle, root, timeout = FC_LEARNER_STARTUP_MS) {
  const file = await open(bundle, 'r');
  let actual;
  try {
    const header = Buffer.alloc(pinHeader.length + 41);
    const { bytesRead } = await file.read(header);
    const text = header.toString();
    if (bytesRead !== header.length || !text.startsWith(pinHeader) || !/^[a-f0-9]{40}\n$/.test(text.slice(pinHeader.length)))
      throw Object.assign(new Error('FC_LEARNER_BUNDLE_INVALID: Build the learner before launching it.'), { code: 'FC_LEARNER_BUNDLE_INVALID' });
    actual = text.slice(pinHeader.length, -1);
  } finally {
    await file.close();
  }
  const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root, timeout, windowsHide: true });
  const expected = stdout.trim();
  if (actual !== expected)
    throw Object.assign(new Error(`FC_LEARNER_PIN_MISMATCH: Bundle uses Hopper ${actual}, checkout is ${expected}.`), {
      code: 'FC_LEARNER_PIN_MISMATCH', expected, actual,
    });
  return actual;
}

function startupError(code, elapsedMs, stage, detail) {
  return Object.assign(new Error(`${code}: ${elapsedMs} ms in ${stage}. ${detail}`), { code, elapsedMs, stage });
}

export function waitForLearner(child, startedAt, { limitMs = FC_LEARNER_STARTUP_MS, onListening = () => {}, fcSha } = {}) {
  return new Promise((resolveReady, reject) => {
    const elapsed = () => Math.round(performance.now() - startedAt);
    let stage = 'worker-entry';
    let listening;
    const onMessage = message => {
      if (message?.type === 'fc-learner-phase') stage = message.phase;
      if (message?.type === 'fc-learner-listening' && !listening) {
        if (pastDeadline()) return timedOut();
        listening = { ...message, elapsedMs: elapsed() };
        stage = 'warm';
        onListening(listening);
      }
      if (message?.type !== 'fc-learner-ready') return;
      if (pastDeadline()) return timedOut();
      if (!listening || message.port !== listening.port || (fcSha && fcSha !== message.fcSha)) {
        fail('FC_LEARNER_STARTUP_FAILED', 'The worker returned inconsistent readiness receipts.');
        child.kill();
        return;
      }
      cleanup();
      resolveReady({ ...message, elapsedMs: elapsed() });
    };
    const onExit = (code, signal) => fail('FC_LEARNER_STARTUP_EXITED', `Worker exited with ${signal ?? code}.`);
    const onError = error => fail('FC_LEARNER_STARTUP_FAILED', error.message);
    const cleanup = () => {
      clearTimeout(deadline);
      child.off('message', onMessage);
      child.off('exit', onExit);
      child.off('error', onError);
    };
    const fail = (code, detail) => {
      cleanup();
      reject(startupError(code, elapsed(), stage, detail));
    };
    const remaining = () => limitMs - (performance.now() - startedAt);
    const pastDeadline = () => remaining() <= 0;
    const timedOut = () => {
      fail('FC_LEARNER_STARTUP_TIMEOUT', `Startup limit ${limitMs} ms.`);
      child.kill();
    };
    let deadline;
    const armDeadline = () => {
      deadline = setTimeout(() => {
        if (pastDeadline()) timedOut();
        else armDeadline();
      }, Math.max(0, Math.ceil(remaining())));
    };
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.once('error', onError);
    armDeadline();
  });
}

async function main(args) {
  if (args.length && (args[0] !== '--' || !args[1]))
    throw new Error('Usage: node integrations/tray/start-learner.mjs [-- <command> [args...]]');
  const checkout = hopperEnv('ANORHA_HOPPER_ROOT', 'ANORHA_FC_ROOT');
  if (!checkout) throw new Error('Set ANORHA_HOPPER_ROOT to the Hopper checkout.');
  const root = resolve(checkout);
  const bundle = join(root, 'build', 'fc-learner.mjs');
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const pinTimedOut = () => startupError('FC_LEARNER_STARTUP_TIMEOUT', elapsed(), 'bundle-pin',
    `Startup limit ${FC_LEARNER_STARTUP_MS} ms.`);
  let deadline;
  let fcSha;
  try {
    fcSha = await Promise.race([
      checkLearnerPin(bundle, root),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(pinTimedOut()), FC_LEARNER_STARTUP_MS);
      }),
    ]);
    if (elapsed() >= FC_LEARNER_STARTUP_MS) throw pinTimedOut();
  } catch (error) {
    if (error.killed) throw pinTimedOut();
    throw error;
  } finally {
    clearTimeout(deadline);
  }

  const child = fork(bundle, [fcSha], { cwd: root, execArgv: [], windowsHide: true });
  const ready = waitForLearner(child, startedAt, {
    fcSha, onListening: message => process.stdout.write(JSON.stringify(message) + '\n'),
  });
  const exited = once(child, 'exit').catch(() => []);
  let command;
  const stop = () => {
    command?.kill();
    if (child.connected) child.disconnect();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    process.stdout.write(JSON.stringify(await ready) + '\n');
    if (args.length) {
      command = spawn(args[1], args.slice(2), { stdio: 'inherit', windowsHide: true });
      const [code] = await once(command, 'exit');
      process.exitCode = code ?? 1;
    } else {
      const [code] = await exited;
      process.exitCode = code ?? 1;
    }
  } finally {
    if (child.connected) child.disconnect();
    await exited;
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
