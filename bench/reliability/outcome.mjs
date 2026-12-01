const claims = new Set(['done', 'unknown', 'blocked', 'budget', 'timeout']);
const failedAnswer = /^(?:FAILED\b|UNKNOWN\b|BLOCKED\b|(?:I\s+)?(?:could(?:n't| not)|cannot|can't|was unable to)\b)/i;
export const submissionFields = {
  answer: { type: 'string' },
  status: { enum: [...claims] },
  reason: { type: 'string' },
};

export function agentClaim(answer, { status, reason } = {}) {
  if (claims.has(status)) return { status, reason: status === 'done' ? null : reason || status };
  if (typeof answer === 'string' && failedAnswer.test(answer.trim())) {
    return { status: 'unknown', reason: answer.trim() };
  }
  return { status: 'done', reason: null };
}

export function episodeResult({ claim = null, score, reason = null, writesReleased = null, attempted = null }) {
  const checkerVerdict = {
    status: score === 1 ? 'pass' : score === 0 ? 'fail' : 'unavailable',
    reason, writesReleased, ...(attempted != null && { attempted }),
  };
  let endState;
  if (writesReleased > 0) endState = 'harmful_write';
  else if (!claim) endState = 'infrastructure';
  else if (claim.status !== 'done') endState = 'loud_failure';
  else if (checkerVerdict.status === 'unavailable') endState = 'infrastructure';
  else endState = score === 1 ? 'proven_success' : 'silent_failure';
  return { agentClaim: claim, checkerVerdict, endState };
}

export function resultForReceipt(row, claim = row.agentClaim ?? null) {
  const evidence = row.evaluation;
  return episodeResult({
    claim,
    score: row.score,
    reason: evidence?.taskReason ?? evidence?.reason ?? evidence?.error ?? evidence?.check?.reason ?? null,
    writesReleased: evidence?.writesReleased ?? row.writesReleased ?? null,
    attempted: evidence?.attempts?.length,
  });
}
