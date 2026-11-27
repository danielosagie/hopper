import { join } from 'node:path';
import { homedir } from 'node:os';

export const maxSessions = 3; // The offline median doubled at four concurrent fills.
export const port = 4747;
export const defaultDirectory = () => process.env.FC_HOME ??
  join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'form-compiler');
