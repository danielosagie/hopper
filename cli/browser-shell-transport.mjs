import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { defaultDirectory } from '../server/config.mjs';
import { commandHelp, failure } from './browser-shell.mjs';

const daemonFile = fileURLToPath(new URL('./browser-shell-daemon.mjs', import.meta.url));

export async function serveBrowserShell(path, shell, { token, idleMs, onIdle, onResult } = {}) {
  let queue = Promise.resolve();
  let idle;
  let connections = 0;
  function resetIdle() {
    if (idleMs && !connections) idle = setTimeout(onIdle, idleMs);
  }
  const server = createServer({ allowHalfOpen: true }, socket => {
    clearTimeout(idle);
    connections++;
    socket.on('error', () => socket.destroy());
    socket.setTimeout(30_000, () => socket.destroy());
    let request = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      request += chunk;
      if (request.length > 96_000) socket.destroy();
    });
    socket.on('end', () => {
      socket.setTimeout(0);
      queue = queue.then(async () => {
        let command, args, result;
        try {
          const parsed = JSON.parse(request);
          if (token && (typeof parsed.token !== 'string' ||
              Buffer.byteLength(parsed.token) !== token.length ||
              !timingSafeEqual(Buffer.from(parsed.token), Buffer.from(token)))) {
            socket.end(JSON.stringify(failure('The Hopper shell credential is invalid.', 'hopper --help')));
            return;
          }
          ({ command, args } = parsed);
          result = await shell.call(command, args);
        } catch (error) {
          result = failure(error.message, 'hopper --help');
        }
        await onResult?.({ command, args, result });
        socket.end(JSON.stringify(result));
      }).catch(() => socket.destroy());
    });
    socket.once('close', () => { if (--connections === 0) resetIdle(); });
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(path, () => { server.removeListener('error', reject); ready(); });
  });
  resetIdle();
  return async () => {
    clearTimeout(idle);
    await new Promise((ready, reject) => server.close(error => error ? reject(error) : ready()));
    await shell.close();
  };
}

function request({ path, token }, command, args) {
  return new Promise((ready, reject) => {
    const socket = createConnection(path);
    let reply = '';
    socket.setEncoding('utf8');
    socket.once('connect', () => socket.end(JSON.stringify({ command, args, token })));
    socket.on('data', chunk => { reply += chunk; });
    socket.once('error', reject);
    socket.once('end', () => {
      try { ready(JSON.parse(reply)); }
      catch { reject(Error('The Hopper daemon did not return a receipt.')); }
    });
  });
}

export async function browserShellAddress(directory) {
  directory ??= await defaultDirectory();
  await mkdir(directory, { mode: 0o700, recursive: true });
  const file = join(directory, 'shell-address');
  const readToken = async () => (await readFile(file, 'utf8')).trim();
  let token;
  try { token = await readToken(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const candidate = randomBytes(24).toString('hex');
    const temporary = file + '.' + candidate;
    await writeFile(temporary, candidate, { mode: 0o600, flag: 'wx' });
    try { await link(temporary, file); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    finally { await unlink(temporary); }
    token = await readToken();
  }
  if (!/^[0-9a-f]{48}$/.test(token)) throw Error('Invalid Hopper shell credential in ' + file + '.');
  return { path: '\0hopper-' + createHash('sha256').update(token).digest('hex'), token };
}

export function browserShellErrorLines(result) {
  return [
    ...result.ok ? [] : ['Error: ' + result.message],
    ...result.details ? ['Failed statement: ' + JSON.stringify(result.details)] : [],
    ...result.candidates?.length ? ['Candidates:\n' + result.candidates.join('\n')] : [],
    ...result.next ? ['Next: ' + result.next] : [],
  ];
}

function printReceipt(result) {
  const errors = browserShellErrorLines(result);
  if (!result.ok) console.error(errors.shift());
  if (result.message && result.ok) console.log(result.message);
  for (const receipt of result.proof ?? []) console.log('Receipt: ' + JSON.stringify(receipt));
  if (result.guard) console.log('Guard: ' + JSON.stringify(result.guard));
  if (result.result !== undefined) console.log('Result: ' + JSON.stringify(result.result));
  if (result.planId) console.log('Replay plan: ' + result.planId);
  for (const statement of result.statements ?? []) console.log('Statement: ' + JSON.stringify(statement));
  if (result.summary !== undefined) console.log('Summary: ' + result.summary);
  if (result.view) console.log(result.view);
  console.log(result.diff ? 'View diff:\n' + result.diff : 'View diff: (no changes)');
  for (const error of errors) console.error(error);
  if (!result.ok) process.exitCode = 1;
}

export async function runBrowserShell(command, args) {
  const singleStep = process.env.HOPPER_SHELL_SINGLE_STEP === '1';
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return console.log(commandHelp(command, singleStep));
  if (command === 'upload' && args.length === 2) args = [args[0], resolve(args[1])];
  if (command === 'exec') {
    if (singleStep) return printReceipt(failure('This session accepts single-step commands.', 'hopper --help'));
    if (args.length || process.stdin.isTTY) return printReceipt(failure('Pipe a program into stdin.', 'hopper exec --help'));
    let code = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      code += chunk;
      if (code.length > 12_000) return printReceipt(failure('Programs are limited to 12000 characters.', 'hopper exec --help'));
    }
    args = [code];
  }
  const endpoint = process.env.HOPPER_SHELL_SOCKET;
  const address = endpoint ? { path: endpoint } : await browserShellAddress();
  const unavailable = error => ['ENOENT', 'ECONNREFUSED'].includes(error.code);
  try { return printReceipt(await request(address, command, args)); }
  catch (error) {
    if (!unavailable(error)) throw error;
    if (endpoint || command !== 'open') return printReceipt(failure('No Hopper shell is listening.', 'hopper open --help'));
  }
  const daemon = spawn(process.execPath, [daemonFile], { detached: true, stdio: 'ignore' });
  daemon.unref();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await delay(100);
    try { return printReceipt(await request(address, command, args)); }
    catch (error) { if (!unavailable(error)) throw error; }
  }
  return printReceipt(failure('The Hopper daemon could not start.', 'hopper open --help'));
}
