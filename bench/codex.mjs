import { homedir } from 'node:os';
import { join } from 'node:path';

export const codexBenchmarkHome = join(homedir(), '.codex-bench');
export const solDefault = 'gpt-6.2-sol-default';

export function codexBenchmarkModel(id) {
  return {
    name: id === solDefault ? 'gpt-6.2-sol' : id,
    serviceTier: id === 'gpt-6.2-sol' ? 'ultrafast' : undefined,
  };
}
