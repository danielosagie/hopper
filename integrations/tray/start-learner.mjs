import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FC_LEARNER_STARTUP_MS = 30_000;

export function waitForLearner(child, startedAt, limitMs = FC_LEARNER_STARTUP_MS) {
  return new Promise((resolveReady, reject) => {
    const elapsed = () => Math.round(performance.now() - startedAt);
    let phase = 'node-and-tsx';
    const onMessage = message => {
      if (message?.type === 'fc-learner-phase') phase = message.phase;
      if (message?.type !== 'fc-learner-ready') return;
      if (performance.now() - startedAt >= limitMs) {
        timedOut();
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
      reject(Object.assign(new Error(`${code}: ${elapsed()} ms in ${phase}. ${detail}`), { code }));
    };
    const timedOut = () => {
      fail('FC_LEARNER_STARTUP_TIMEOUT', `FC_LEARNER_STARTUP_MS limit ${limitMs} ms.`);
      child.kill();
    };
    const deadline = setTimeout(timedOut, Math.max(0, limitMs - (performance.now() - startedAt)));
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

async function main(trayRoot) {
  if (!trayRoot) throw new Error('Provide the tray source checkout path.');
  const startedAt = performance.now();
  const child = fork(resolve(trayRoot, 'scripts/serve-fc-learner.mts'), [], {
    cwd: trayRoot, execArgv: ['--import', 'tsx'], windowsHide: true,
  });
  const ready = waitForLearner(child, startedAt);
  // Handle spawn errors through the readiness promise and wait for cleanup on
  // a timeout or shutdown. Closing IPC also stops the listener on Windows.
  const closed = once(child, 'close').catch(() => []);
  const stop = () => { if (child.connected) child.disconnect(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    process.stdout.write(JSON.stringify(await ready) + '\n');
    const [code] = await closed;
    process.exitCode = code === 0 ? 0 : 1;
  } catch (error) {
    process.stderr.write(error.message + '\n');
    await closed;
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv[2]);
}
