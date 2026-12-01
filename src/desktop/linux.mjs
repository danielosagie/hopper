import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { DesktopSource, JsonPeer } from './source.mjs';

const run = promisify(execFile);

export class LinuxSource extends DesktopSource {
  static async open(container) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container ?? '')) {
      throw Error('Pass a local B3 benchmark container name.');
    }
    const { stdout } = await run('docker', ['inspect', '--type', 'container', '--format',
      '{{.Id}} {{.HostConfig.NetworkMode}} {{index .Config.Labels "org.hopper.desktop"}} {{len .Mounts}}', container],
    { timeout: 10000 });
    const [id, network, type, mounts] = stdout.trim().split(' ');
    if (!/^[a-f0-9]{64}$/.test(id) || network !== 'none' || type !== 'benchmark' || mounts !== '0') {
      throw Error('Choose an offline B3 container without host mounts.');
    }
    const [adapter, observer] = await Promise.all([
      readFile(new URL('./linux/adapter.py', import.meta.url), 'utf8'),
      readFile(new URL('../../bench/desktop/observer.py', import.meta.url), 'utf8'),
    ]);
    const script = ['import sys, types', 'module = types.ModuleType("observer")',
      'sys.modules["observer"] = module',
      'exec(compile(' + JSON.stringify(observer) + ', "observer.py", "exec"), module.__dict__)', adapter].join('\n');
    return new LinuxSource(new JsonPeer('docker', ['exec', '-i', id, '/usr/bin/python3', '-u', '-c', script]));
  }
}
