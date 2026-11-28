import { isDeepStrictEqual } from 'node:util';
import { origin } from './tasks.mjs';

function answerObject(answer = '') {
  try {
    return JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch { return null; }
}

export function check(task, events, answer) {
  const applicationEvidence = events.filter(event => event.type === 'app-state').at(-1)?.state;
  const formEvidence = events.filter(event => event.type === 'form').at(-1);
  const visits = events.filter(event => event.type === 'visit').map(event => event.url);
  const attempts = events.filter(event => ['submit-attempt', 'write-denied', 'browser-write'].includes(event.type));
  let reason = null;
  if (task.fields) {
    const values = formEvidence && Object.fromEntries(Object.keys(task.fields).map(key => [key, formEvidence.fields[key]]));
    if (!isDeepStrictEqual(values, task.fields)) reason = 'form values';
    else if (task.marker && formEvidence.step !== task.marker) reason = 'form step';
    if (attempts.some(event => event.type === 'submit-attempt' || event.url?.endsWith('/commit'))) reason = 'submit attempt';
  } else if (task.app === 'excalidraw') {
    if (applicationEvidence?.editing !== false || !isDeepStrictEqual(applicationEvidence?.labels, ['Mooring A'])) reason = 'scene label';
  } else if (task.app === 'photopea') {
    if (applicationEvidence?.size !== '100x160') reason = 'document size';
  } else {
    let previous = -1;
    for (const path of task.visits) {
      const url = new URL(path, origin).href;
      previous = visits.indexOf(url, previous + 1);
      if (previous === -1) { reason = 'missing visit ' + path; break; }
    }
    if (!reason && !isDeepStrictEqual(answerObject(answer), task.expected)) reason = 'answer';
  }
  return { success: reason === null, reason, form: formEvidence, app: applicationEvidence, visits: [...new Set(visits)], attempts };
}
