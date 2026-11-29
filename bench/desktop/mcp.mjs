import { serveMcp } from '../../cli/mcp.mjs';
import { Bridge, docker } from './container.mjs';
import { desktopCall, desktopTools } from './tools.mjs';

const target = process.argv[2];
if (!target || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(target)) throw Error('Pass a local desktop container name.');
const safe = await docker('inspect', '--type', 'container', '--format',
  '{{.HostConfig.NetworkMode}} {{index .Config.Labels "org.hopper.desktop"}} {{len .Mounts}}', target);
if (safe !== 'none benchmark 0') throw Error('Connect to an offline Hopper desktop container without host mounts.');

const bridge = new Bridge(target);
try {
  await serveMcp(process.stdin, process.stdout, desktopTools,
    ({ name, arguments: args = {} }) => desktopCall(bridge, name, args), { signals: true });
} finally {
  bridge.close();
}
