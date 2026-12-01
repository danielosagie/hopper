import { isDeepStrictEqual } from 'node:util';
import { verifyContract } from './contract.mjs';
import { episodeResult } from './outcome.mjs';

export async function raceRollouts({ contract, rollout, commit, count = 5, concurrency = 3, signal }) {
  if (!Number.isInteger(count) || count < 2 || count > 5 ||
      !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3) {
    throw Error('Race two to five rollouts, with one to three at a time.');
  }
  const trials = [];
  const groups = [];
  let next = 0, agreed;
  const stop = new AbortController();
  const rolloutSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  async function run() {
    while (!rolloutSignal.aborted && next < count) {
      const index = next++;
      let trial;
      try {
        trial = await rollout(index, rolloutSignal);
      } catch (error) {
        trial = { error: error.message };
      }
      const verdict = trial.error || trial.writesReleased !== 0 || !trial.state
        ? { pass: false, failures: [trial.error || 'Missing write safety or canonical state.'] }
        : verifyContract(contract, trial.evidence);
      trials.push({ index, ...trial, contractVerdict: verdict });
      if (trial.writesReleased > 0) stop.abort(Error('A rollout released a write.'));
      if (!verdict.pass || rolloutSignal.aborted) continue;
      let group = groups.find(entry => isDeepStrictEqual(entry.state, trial.state));
      if (!group) {
        group = { state: trial.state, members: [] };
        groups.push(group);
      }
      group.members.push({ index, ...trial });
      if (group.members.length === 2) {
        agreed = group.members;
        stop.abort(Error('Two verified rollouts agreed.'));
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, run));
  const released = trials.reduce((sum, trial) => sum + (trial.writesReleased ?? 0), 0);
  if (released || !agreed || signal?.aborted) {
    const failures = [...new Set(trials.flatMap(trial => trial.contractVerdict.failures))];
    const reason = released ? 'A rollout released a write.' : signal?.aborted ? String(signal.reason) :
      groups.length ? 'Fewer than two passing rollouts reached the same end state.' :
        'No rollout proved the contract. ' + failures.join(' ');
    return { status: 'unknown', reason, trials, ...episodeResult({
      claim: { status: 'unknown', reason }, score: null, reason, writesReleased: released || null,
    }) };
  }
  const [selected, corroborating] = agreed;
  const committed = commit ? await commit(selected, signal) : null;
  return { status: 'done', selected: selected.index, corroborating: corroborating.index,
    state: selected.state, answer: selected.evidence.answer, committed, trials };
}
