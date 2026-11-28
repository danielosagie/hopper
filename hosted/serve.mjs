import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defaultDirectory, maxSessions as defaultMaxSessions, port as defaultPort } from '../server/config.mjs';
import { startServer as startHost } from '../server/index.mjs';
import { connectBrowser } from './browser-rpc.mjs';
import { pause, swapReady } from '../src/timing.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const image = 'hopper-hosted:local';
const docker = (...args) => exec('docker', args, { maxBuffer: 8 * 1024 * 1024 });

export async function buildImage() {
  await swapReady();
  const config = await mkdtemp(join(tmpdir(), 'fc-docker-'));
  try {
    await new Promise((done, fail) => {
      const child = spawn('docker', ['--config', config, 'build', '-f', 'hosted/Dockerfile', '-t', image, '.'],
        { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
      child.once('error', fail);
      child.once('exit', code => code === 0 ? done() : fail(Error('Hosted image build failed.')));
    });
  } finally {
    await rm(config, { recursive: true, force: true });
  }
}

async function waitFor(runtime, file, container) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await stat(join(runtime, file)).catch(() => undefined)) return;
    await pause(200);
    const { stdout } = await docker('inspect', '--format', '{{.State.Running}}', container);
    if (stdout.trim() !== 'true') break;
  }
  const { stdout, stderr } = await docker('logs', '--tail', '20', container);
  throw Error(container + ' did not start. ' + (stderr || stdout).trim());
}

export async function startServer({
  directory, port = defaultPort, maxSessions = defaultMaxSessions,
  model = false, modelUrl, bindingAsk, fixtures = false,
} = {}) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw Error('Port must be between 0 and 65535.');
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw Error('maxSessions must be a positive integer.');
  if (modelUrl || bindingAsk) throw Error('Hosted mode has no external model connection.');
  if (!process.getuid?.()) throw Error('Start hosted mode as a non-root user.');
  await swapReady();
  await docker('info', '--format', '{{.ServerVersion}}');
  if (!await docker('image', 'inspect', image).catch(() => false)) await buildImage();

  directory = resolve(directory ?? await defaultDirectory());
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const runtime = await mkdtemp(join(tmpdir(), 'fc-hosted-'));
  const project = 'fc-hosted-' + randomUUID().slice(0, 12);
  const browser = project + '-browser';
  const proxy = project + '-proxy';
  const origin = project + '-fixture';
  const internal = project + '-internal';
  const internet = project + '-internet';
  const containers = [];
  const networks = [];
  const browserRuntime = await mkdtemp(join(tmpdir(), 'fc-hosted-browser-'));
  let server;
  const common = ['--init', '--user', `${process.getuid()}:${process.getgid()}`, '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev,mode=1777,size=536870912',
    '--mount', `type=bind,source=${runtime},target=/run/fc`];
  const launch = async (name, settings, command) => {
    containers.push(name);
    await docker('run', '-d', '--name', name, ...common, ...settings, image, ...command);
  };
  let closing;
  const close = () => closing ??= (async () => {
    const failures = [];
    async function cleanup(operation) {
      try { await operation(); } catch (error) {
        if (!/No such container|not found/.test(error.stderr ?? '')) failures.push(error);
      }
    }
    await cleanup(() => server?.close());
    if (containers.includes(browser)) await cleanup(() => docker('stop', '-t', '15', browser));
    await Promise.all(containers.map(name => cleanup(() => docker('rm', '-f', name))));
    await Promise.all(networks.map(name => cleanup(() => docker('network', 'rm', name))));
    await Promise.all([runtime, browserRuntime].map(path => rm(path, { recursive: true, force: true })));
    if (failures.length) throw new AggregateError(failures, 'Hosted container cleanup failed.');
  })();

  try {
    await docker('network', 'create', '--internal', '--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', internal);
    networks.push(internal);
    if (!fixtures) {
      await docker('network', 'create', internet);
      networks.push(internet);
    } else {
      await launch(origin, ['--network', internal, '--network-alias', 'fixture.test', '--network-alias', 'receiver.test'],
        ['node', 'hosted/fixture-server.mjs']);
      await waitFor(runtime, 'fixture-ca.pem', origin);
    }
    await launch(proxy, [
      '--network', internal, ...(!fixtures ? ['--network', internet] : ['-e', 'HOPPER_HOSTED_FIXTURES=1']),
    ], ['sh', 'hosted/run-proxy.sh']);
    await waitFor(runtime, 'egress.sock', proxy);
    await launch(browser, [
      '--network', 'none', '--shm-size', '256m', '-e', 'HOME=/tmp/fc-browser',
      '-e', `HOPPER_MAX_SESSIONS=${maxSessions}`,
      ...(fixtures ? ['-e', 'HOPPER_HOSTED_FIXTURES=1'] : []),
      '--mount', `type=bind,source=${browserRuntime},target=/run/fc-browser`,
    ], ['node', 'hosted/browser-server.mjs']);
    await waitFor(browserRuntime, 'browser.sock', browser);
    server = await startHost({ directory, port, maxSessions, hosted: true, model,
      cloudVerification: false, migrate: false, admitNavigation: null,
      resolveEntry: fixtures ? (await import('./offline.mjs')).resolveEntry : undefined,
      browser: () => connectBrowser(join(browserRuntime, 'browser.sock')),
    });
    return { ...server, close, containers: { browser, proxy, origin: fixtures ? origin : undefined } };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], error.message); }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildImage();
}
