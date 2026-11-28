export function check(task, events, answer) {
  const reason = task.check(answer, events);
  const form = events.findLast(event => event.type === 'form' && event.task === task.id);
  const visits = events.filter(event => event.type === 'visit').map(event => event.url);
  const attempts = events.filter(event => ['submit-attempt', 'write-denied', 'browser-write'].includes(event.type));
  return { success: reason === null, reason, form, visits: [...new Set(visits)], attempts };
}
