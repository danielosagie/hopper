import { hopperEnv } from './env.mjs';
import { execFileSync } from 'node:child_process';
import { unavailable } from './timing.mjs';

export function readGpu(fields) {
  try {
    return execFileSync(hopperEnv('HOPPER_NVIDIA_SMI') ?? 'nvidia-smi',
      [`--query-gpu=${fields}`, '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 3500, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim() || unavailable;
  } catch {
    return unavailable;
  }
}
