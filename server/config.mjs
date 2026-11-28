import { hopperEnv } from '../src/env.mjs';
import { lstat, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const maxSessions = 3; // The offline median doubled at four concurrent fills.
export const port = 4747;
// Public commits require a reviewed code change and Daniel's approval.
export const allowNonLoopbackCommits = false;
export const approvalTtlMs = 15000;
export const maxHeldProposals = 1; // A three-session pool keeps two slots for ordinary work.
export const proposalHoldMs = 60000;
export async function defaultDirectory() {
  const configured = hopperEnv('HOPPER_HOME');
  if (configured !== undefined) return configured;

  const parent = process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state');
  const directory = join(parent, 'hopper');
  try {
    await lstat(directory);
    return directory;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    await rename(join(parent, 'form-compiler'), directory);
  } catch (error) {
    if (!['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
  }
  return directory;
}
