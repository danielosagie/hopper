import { execFileSync } from 'node:child_process';
import { unavailable } from './timing.mjs';

export function readGpu(fields) {
  const executables = process.env.FC_NVIDIA_SMI ? [process.env.FC_NVIDIA_SMI] : ['nvidia-smi'];
  if (!process.env.FC_NVIDIA_SMI && process.platform === 'linux') executables.push('/usr/lib/wsl/lib/nvidia-smi');
  for (const executable of executables) {
    try {
      const output = execFileSync(executable, [`--query-gpu=${fields}`, '--format=csv,noheader,nounits'],
        { encoding: 'utf8', timeout: 3500, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      if (output) return output;
    } catch { /* Try the next driver path if available. */ }
  }
  return unavailable;
}
