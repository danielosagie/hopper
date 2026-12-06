import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const cli = fileURLToPath(new URL('../../cli/hopper.mjs', import.meta.url));

function invoke(command, args, { input, cwd, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'inherit'], timeout: 120000 });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.stdin.on('error', reject);
    child.stdin.end(input);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve(output.trim());
      else reject(Error(basename(command) + ' exited with ' + (signal ?? code)));
    });
  });
}

export async function offlineMcp(name, args) {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-mcp-example-'));
  try {
    const request = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const input = [
      request(1, 'initialize', {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'hopper-example', version: '0.1.0' },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      request(2, 'tools/call', { name, arguments: args }),
    ].join('\n') + '\n';
    const output = await invoke(process.execPath, [cli, 'mcp', '--offline', '--no-model', '--legacy-tools'], {
      input, env: { ...process.env, HOPPER_HOME: directory },
    });
    const call = output.split('\n').map(line => JSON.parse(line)).find(reply => reply.id === 2);
    if (!call?.result || call.result.isError) throw Error(JSON.stringify(call?.error ?? call?.result));
    return call.result.content[0].text;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function claudeMcp(prompt) {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-claude-example-'));
  try {
    const config = join(directory, 'mcp.json');
    await writeFile(config, JSON.stringify({
      mcpServers: { hopper: { command: process.execPath, args: [cli, 'mcp', '--no-model', '--legacy-tools'] } },
    }));
    return await invoke('claude', ['-p', '--strict-mcp-config', '--mcp-config', config,
      '--allowedTools', 'mcp__hopper__hopper_extract', '--', prompt], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
