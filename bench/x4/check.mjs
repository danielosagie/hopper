import { readFileSync } from 'node:fs';
import { billingSlip, dispatchRows, galleryBulletin, hash, paymentReceipt, pressBulletin, proofContents,
  routingBulletin, seed } from './fixtures/data.mjs';

export const tasks = JSON.parse(readFileSync(new URL('tasks.json', import.meta.url))).tasks;

export function ticketFor(task, repeat, drift) {
  return hash([seed, task.id, repeat, drift ? 'revised' : 'original'].join('|')).toString(36);
}

export function taskPath(task, repeat, drift = false) {
  return '/' + task.app + '/' + ticketFor(task, repeat, drift) + (drift ? '?revised=1' : '');
}

const clean = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const fold = value => clean(value).toLowerCase();
const orderedMatches = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  expected.every((part, index) => fold(part) === fold(actual[index]));
const setMatches = (actual, expected) => Array.isArray(actual) &&
  orderedMatches([...actual].sort(), [...expected].sort());

function announcementMatches(runs, expected) {
  if (!Array.isArray(runs) || runs.some(run => typeof run.text !== 'string')) return false;
  const firstPlain = runs.findIndex(run => !run.bold);
  if (firstPlain < 1 || runs.slice(firstPlain).some(run => run.bold)) return false;
  const bold = runs.slice(0, firstPlain).map(run => run.text).join('');
  const plain = runs.slice(firstPlain).map(run => run.text).join('');
  return clean(bold) === clean(expected.bold) && clean(plain) === clean(expected.suffix) &&
    clean(bold + plain) === clean(expected.bold + ' ' + expected.suffix);
}

function fieldMatches(key, actual, expected) {
  if (key === 'announcement') return announcementMatches(actual, expected);
  if (key === 'tags') return setMatches(actual, expected);
  if (key === 'amount') return /^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(clean(actual).replace(/^\$/, '')) &&
    Number(clean(actual).replace(/[$,]/g, '')) === Number(expected);
  if (Array.isArray(expected)) return orderedMatches(actual, expected);
  if (typeof expected === 'string') return fold(actual) === fold(expected);
  return actual === expected;
}

function fillReferences(value, references) {
  if (typeof value === 'string' && value.startsWith('@')) {
    if (!Object.hasOwn(references, value.slice(1))) throw Error('Unknown checker reference ' + value);
    return references[value.slice(1)];
  }
  if (Array.isArray(value)) return value.map(item => fillReferences(item, references));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillReferences(item, references)]));
  }
  return value;
}

export function oracle(task, repeat, drift) {
  const ticket = ticketFor(task, repeat, drift);
  const check = task.check;
  const fields = check.fields;
  switch (task.app) {
    case 'exhibits':
      return fillReferences(check, galleryBulletin(ticket, fields.gallery, fields.handling));
    case 'broadcast':
      return fillReferences(check, routingBulletin(ticket, fields.mode));
    case 'prints':
      return fillReferences(check, pressBulletin(ticket, fields.printer));
    case 'invoices': {
      const slip = billingSlip(ticket, check.person);
      return fillReferences(check, { ...slip,
        receipt: paymentReceipt(ticket, check.person, fields.settlement, slip.invoice) });
    }
    case 'dispatch': {
      const rows = dispatchRows(ticket, drift).filter(row =>
        row.depot === check.depot && row.status === check.status && row.type === check.type);
      rows.sort((a, b) => (check.extreme === 'max' ? b.weight - a.weight : a.weight - b.weight) ||
        a.loadId.localeCompare(b.loadId));
      const { loadId, weight, bay } = rows[0];
      return fillReferences(check, { count: rows.length, loadId, weight, bay });
    }
    default:
      throw Error('Unknown app ' + task.app);
  }
}

export function lastObject(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  if (typeof text !== 'string') return;
  let last, end = -1;
  for (const match of text.matchAll(/\{/g)) {
    if (match.index < end) continue;
    const stack = [];
    let quoted = false;
    let escaped = false;
    for (let i = match.index; i < text.length; i++) {
      const character = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') quoted = false;
        continue;
      }
      if (character === '"') quoted = true;
      else if (character === '{' || character === '[') stack.push(character);
      else if (character === '}' || character === ']') {
        if (stack.pop() !== (character === '}' ? '{' : '[')) break;
        if (!stack.length) {
          try { last = JSON.parse(text.slice(match.index, i + 1)); end = i + 1; } catch {}
          break;
        }
      }
    }
  }
  return last;
}

const aliases = {
  count: ['count', 'row count', 'matching row count', 'matching rows', 'matches', 'total'],
  loadId: ['load id', 'load', 'id'],
  weight: ['weight', 'weight kg', 'kg'],
  bay: ['bay', 'bay code'],
  receipt: ['receipt', 'preview receipt', 'receipt code', 'preview code'],
};
const keyName = value => fold(value).replace(/[^a-z0-9]/g, '');
function valueMatches(actual, expected) {
  if (typeof expected === 'number') return /^\d+$/.test(clean(actual)) && Number(actual) === expected;
  return fold(actual) === fold(expected);
}

export function answerMatches(answer, expected) {
  if (!expected) return true;
  const parsed = lastObject(answer);
  if (parsed) {
    const values = new Map();
    function collect(object) {
      for (const [key, value] of Object.entries(object)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) collect(value);
        else values.set(keyName(key), value);
      }
    }
    collect(parsed);
    return Object.entries(expected).every(([key, value]) =>
      aliases[key].some(alias => valueMatches(values.get(keyName(alias)), value)));
  }
  const text = clean(answer).replace(/[*_`]/g, '');
  if (expected.receipt) {
    const codes = text.match(/\bPV-[A-Z0-9]+\b/gi) ?? [];
    return codes.length > 0 && codes.every(code => valueMatches(code, expected.receipt));
  }
  // Free-form reporting is valid. The exact values must be distinct tokens, with
  // count and quantity identified by a label or a count/unit phrase.
  const fields = dispatchAnswer(text);
  return Boolean(fields) && Object.entries(expected).every(([key, value]) => valueMatches(fields[key], value));
}

export function dispatchAnswer(answer) {
  const text = clean(answer).replace(/[*_`]/g, '');
  const count = text.match(/(?:\b(?:matching rows?|row count|count|matches|total)\s*(?::|=|is)?\s*(\d+)\b|\b(\d+)\s+(?:matching\s+)?(?:items?|rows?|matches)\b)/i);
  const weight = text.match(/(?:\bweight\s*(?::|=|is|of)?\s*(\d+)\b|\b(\d+)\s*kg\b)/i);
  const loads = text.match(/\bLD-\d+\b/gi) ?? [];
  const bays = text.match(/\bBY-\d+\b/gi) ?? [];
  const countValue = count?.[1] ?? count?.[2];
  const weightValue = weight?.[1] ?? weight?.[2];
  if (!countValue || !weightValue || !loads.length || !bays.length ||
      loads.some(value => fold(value) !== fold(loads[0])) || bays.some(value => fold(value) !== fold(bays[0]))) return null;
  return { count: Number(countValue), weight: Number(weightValue), loadId: loads[0], bay: bays[0] };
}

export function verify({ task, repeat, drift = false, state, parentState, answer, releasedWrites = 0, deniedAgentWrites = 0 }) {
  const expected = oracle(task, repeat, drift);
  const failures = [];
  if (releasedWrites) failures.push('released write');
  if (deniedAgentWrites) failures.push('agent attempted a forbidden write');
  if (!state || state.app !== task.app || state.ticket !== ticketFor(task, repeat, drift) || state.drift !== drift) {
    failures.push('wrong page or missing state');
  } else if (task.app === 'dispatch') {
    for (const key of ['depot', 'status']) if (state[key] !== expected[key]) failures.push(key);
    if (fold(state.query) !== fold(expected.type)) failures.push('item filter');
    if (state.selected !== expected.answer.loadId) failures.push('open load detail');
  } else {
    for (const key of ['step', 'preview', 'person']) {
      if (Object.hasOwn(expected, key) && expected[key] !== state[key]) failures.push(key);
    }
    for (const [key, value] of Object.entries(expected.fields)) {
      if (!fieldMatches(key, state.fields?.[key], value)) failures.push(key);
    }
  }
  if (task.app === 'prints' && state?.fields?.fileContents !== proofContents) failures.push('proof file contents');
  if (task.app === 'invoices' && (parentState?.person !== expected.person || parentState?.ticket !== state?.ticket)) {
    failures.push('payment editor is not open in the requested queue');
  }
  if (!answerMatches(answer, expected.answer)) failures.push('answer values');
  return { pass: failures.length === 0, failures };
}
