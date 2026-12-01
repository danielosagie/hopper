import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { episodeMaxMs } from './episodes.mjs';

const here = name => fileURLToPath(new URL(name, import.meta.url));

export function browser(checkout, fixtures = false) {
  const child = spawn('unshare', ['-Urn', 'sh', '-c', 'ip link set lo up && exec "$@"', 'miniwob',
    process.execPath, here('worker.mjs'), checkout, ...(fixtures ? ['--teacher-fixtures'] : [])],
  { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  let replyId = 0;
  let close;
  const pending = new Map();
  const opened = new Promise((resolve, reject) => {
    function fail(error) {
      reject(error);
      for (const { reject } of pending.values()) reject(error);
      pending.clear();
    }
    child.on('message', message => {
      if (message.ready) return resolve(message);
      const callback = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) callback?.reject(Error(message.error));
      else callback?.resolve(message.value);
    });
    child.once('error', fail);
    child.once('exit', (code, signal) => fail(Error('MiniWoB++ worker exited ' + (code ?? signal) + '.')));
  });
  opened.catch(() => {});
  let exited = false;
  const closed = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
  const ready = Promise.race([opened, sleep(250000, undefined, { ref: false }).then(() => { throw Error('Chromium did not start.'); })]);
  return {
    opened: ready,
    available: () => !exited && child.connected,
    request(method, params) {
      const id = ++replyId;
      let timer;
      return new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          pending.delete(id);
          child.kill('SIGKILL');
          reject(Error('MiniWoB++ worker timed out during ' + method + '.'));
        }, episodeMaxMs);
        pending.set(id, { resolve, reject });
        child.send({ id, method, params }, error => {
          if (!error) return;
          pending.delete(id);
          reject(error);
        });
      }).finally(() => clearTimeout(timer));
    },
    close() {
      if (!close) {
        if (child.connected) child.send({ method: 'close' }, () => {});
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        close = closed.finally(() => clearTimeout(timer));
      }
      return close;
    },
  };
}

export function evaluator(python, checkout) {
  const child = spawn(python, [here('evaluate.py'), join(checkout, 'miniwob/reward.py')],
    { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  let sequence = 0, stopped;
  const fail = error => {
    stopped = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  child.on('error', fail);
  child.stdin.on('error', fail);
  const closed = new Promise(resolve => child.on('close', code => {
    fail(Error('The Farama reward process stopped with exit ' + code + '.'));
    resolve();
  }));
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const { id, reward } = JSON.parse(line);
      const reply = pending.get(id);
      pending.delete(id);
      if ([-1, 0, 1].includes(reward)) reply?.resolve(reward);
      else reply?.reject(Error('Farama returned an invalid binary reward.'));
    } catch (error) { fail(error); }
  });
  return {
    score(metadata) {
      if (stopped) return Promise.reject(stopped);
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        child.stdin.write(JSON.stringify({ id, metadata }) + '\n');
      });
    },
    close() {
      child.stdin.end();
      return closed;
    },
  };
}
