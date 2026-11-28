const replayTools = new Set(['hopper_act', 'hopper_code', 'hopper_run', 'hopper_extract']);
const dynamicTarget = value => {
  if (!value || typeof value !== 'object') return false;
  if (Object.keys(value).some(key => ['ref', 'id', 'at', 'to', 'intents'].includes(key))) return true;
  return Object.values(value).some(dynamicTarget);
};

export function saveSkill(events, { sessionId, startUrl }) {
  const steps = [];
  const documents = new Set([startUrl]);
  for (const { name, args = {}, error, response } of events) {
    if (error || ['hopper_point', 'hopper_screenshot'].includes(name)) return;
    if (args.sessionId && args.sessionId !== sessionId || args.url && name !== 'hopper_act') return;
    if (name === 'hopper_see') continue;
    if (!replayTools.has(name) || dynamicTarget(args) || /\bn[1-9]\d*\b/.test(args.code ?? '')) return;
    const { sessionId: unused, ...input } = args;
    steps.push({ name, input });
    try {
      const result = JSON.parse(response);
      for (const visit of result.visited ?? []) {
        if (visit.url) documents.add(visit.url);
      }
    } catch {}
  }
  if (steps.length) return { startUrl, steps, documents: [...documents] };
}

export function stepCount(events) {
  return events.reduce((total, { name, args = {}, response }) => {
    if (!['hopper_act', 'hopper_code', 'hopper_run'].includes(name)) return total;
    try {
      const value = JSON.parse(response);
      if (Array.isArray(value.proof)) return total + value.proof.filter(item => item.op).length;
    } catch {}
    return total + (args.actions?.length ?? args.steps?.length ?? args.intents?.length ?? 1);
  }, 0);
}
