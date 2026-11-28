// Round up the per-unit 90th percentiles from the F20 and F21 three-slot receipts.
const boardMs = 17000;
const applicationMs = 23000;
const rankingMs = 17000;
const clusterMs = 55000;
const measuredSlots = 3;
const tripwireMs = 45 * 60 * 1000;

export function passBudget({ boards = 0, applications = 0, ranking = 0, clustering = 0 }, concurrency) {
  const slots = Math.min(concurrency, measuredSlots);
  const workMs = 2 * (Math.ceil(boards / slots) * boardMs +
    Math.ceil(applications / slots) * applicationMs + ranking * rankingMs) + clustering * clusterMs;
  return Math.min(tripwireMs, 60000 + workMs);
}

export function pressureSlots({ load1, swap }, concurrency) {
  if (typeof swap === 'number' && swap > 0.9) return 0;
  return (typeof load1 === 'number' && load1 >= 6) || (typeof swap === 'number' && swap >= 0.5) ? 1 : concurrency;
}
