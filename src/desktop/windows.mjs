import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DesktopSource, JsonPeer } from './source.mjs';

const run = promisify(execFile);
const sourceFile = name => fileURLToPath(new URL('./windows/' + name, import.meta.url));
const native = process.platform === 'win32';
const drive = native ? 'F:\\hopper-d1' : '/mnt/f/hopper-d1';
const system = native ? process.env.SystemRoot ?? 'C:\\Windows' : '/mnt/c/Windows';
const framework = join(system, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

async function winPath(file) {
  if (native) return file;
  return (await run('wslpath', ['-w', file], { timeout: 4000 })).stdout.trim();
}

export async function windowsHelper() {
  await mkdir(drive, { recursive: true });
  const files = ['Win32.cs', 'Program.cs'];
  const inputs = await Promise.all(files.map(file => readFile(sourceFile(file))));
  const hash = createHash('sha256');
  for (const input of inputs) hash.update(input);
  const directory = join(drive, 'helper-' + hash.digest('hex').slice(0, 16));
  await mkdir(directory, { recursive: true });
  const binary = join(directory, 'HopperDesktop.exe');
  if (await stat(binary).then(file => file.isFile(), () => false)) return binary;
  for (const [index, file] of files.entries()) await writeFile(join(directory, file), inputs[index]);
  const build = await mkdtemp(join(directory, 'build-'));
  const output = join(build, 'HopperDesktop.exe');
  const target = await winPath(output);
  const lib = await winPath(join(framework, 'WPF'));
  const references = ['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map(name =>
    '/reference:' + win32.join(lib, name));
  await run(join(framework, 'csc.exe'), ['/nologo', '/platform:x64', '/optimize+', '/target:exe', '/out:' + target,
    '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Windows.Forms.dll', ...references,
    ...await Promise.all(files.map(name => winPath(join(directory, name))))],
  { timeout: 30000, cwd: directory, windowsHide: true }).catch(error => { throw Error(error.stdout?.trim() || error.message); });
  const { rename } = await import('node:fs/promises');
  await rename(output, binary).catch(async error => {
    if (!await stat(binary).then(file => file.isFile(), () => false)) throw error;
  });
  return binary;
}

let packagePath;
async function calculatorExecutable() {
  packagePath ??= run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '$p = Get-AppxPackage -Name Microsoft.WindowsCalculator | Select-Object -First 1; if ($p) { Join-Path $p.InstallLocation "CalculatorApp.exe" }'],
  { timeout: 10000, windowsHide: true }).then(({ stdout }) => stdout.trim());
  return packagePath;
}

export class WindowsSource extends DesktopSource {
  static async open({ app, fixture = null, mode = 'tree', helper } = {}) {
    if (!['notepad', 'wordpad', 'paint', 'calculator'].includes(app)) throw Error('Choose Notepad, WordPad, Paint or Calculator.');
    const binary = helper ?? await windowsHelper();
    const directory = await mkdtemp(join(drive, app + '-'));
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(fixture), { flag: 'wx' });
    const path = app === 'calculator' ? await calculatorExecutable() : '';
    const peer = new JsonPeer(binary, [app, await winPath(directory), mode, path], { windowsHide: true });
    const source = new WindowsSource(peer);
    source.directory = directory;
    return source;
  }

  check() { return this.peer.call('check'); }
}
