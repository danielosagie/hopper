import { join } from 'node:path';
import { homedir } from 'node:os';

export const maxSessions = 3; // The offline median doubled at four concurrent fills.
export const port = 4747;
// Public commits require a reviewed code change and Daniel's approval.
export const allowNonLoopbackCommits = false;
export const approvalTtlMs = 15000;
export const maxHeldProposals = 1; // A three-session pool keeps two slots for ordinary work.
export const proposalHoldMs = 60000;
export const defaultDirectory = () => process.env.FC_HOME ??
  join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'form-compiler');
