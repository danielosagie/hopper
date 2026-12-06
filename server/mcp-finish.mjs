import { isDeepStrictEqual } from 'node:util';
import { clean, textOf } from '../src/observe.mjs';
import { refOf, targetName } from '../src/mcp-targets.mjs';
import { badRequest } from './errors.mjs';
import { customPicker } from './mcp-picker.mjs';

const fieldKinds = new Set(['dropdown', 'text', 'textarea', 'toggle', 'choice']);
const scalar = value => ['string', 'number', 'boolean'].includes(typeof value);

export function finishInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Provide the expected browser state.');
  const { fields = [], step, preview, claim = 'done' } = input;
  const label = value => typeof value === 'string' && value.trim() && value.length <= 200;
  if (!Array.isArray(fields) || fields.length > 24 || !fields.every(field => {
    if (!field || !scalar(field.value)) return false;
    const { id, ref, label } = field;
    return [id, ref, label].filter(value => value !== undefined).length === 1 &&
      (Number.isSafeInteger(id) && id > 0 || typeof ref === 'string' && /^n\d+$/.test(ref) ||
        typeof label === 'string' && label.trim() && label.length <= 200);
  }) || [step, preview].some(value => value !== undefined && !label(value)) || !['done', 'unknown'].includes(claim)) {
    throw badRequest('Supply field values, the current step or a preview name and a done or unknown claim.');
  }
}

export async function verifyCompletion(session, input, audit, browser) {
  finishInput(input);
  const { fields = [], step, preview, claim = 'done' } = input;
  const controls = session.controls.filter(field => field.visible && fieldKinds.has(field.kind) && !field.commit);
  const evidence = [];
  const reasons = [];
  let unavailable = 0;
  if (!audit.verified || audit.writesReleased !== 0) reasons.push('The browser guard cannot attest to a dry finish.');
  if (session.gate && session.gate !== 'form unavailable') reasons.push('The page is gated.');
  if (claim === 'unknown') reasons.push('The agent reported unknown.');
  if (!fields.length && !step && !preview) reasons.push('Supply the field values, step or preview required by the task.');
  for (const { id, ref, label, value } of fields) {
    const matches = controls.filter(field => id !== undefined ? field.id === id : ref !== undefined ?
      refOf(field.node) === ref : targetName(field.label) === targetName(label));
    const [field] = matches;
    if (matches.length !== 1) {
      const candidates = matches.map(match => refOf(match.node)).slice(0, 6);
      evidence.push({ id, ref, label, expected: value, matched: false, issue: candidates.length ? 'ambiguous' : 'unavailable',
        ...(candidates.length && { candidates }) });
      if (candidates.length) reasons.push((label ?? ref ?? id) + ' matches ' + candidates.join(', ') + '. Specify one ref.');
      else unavailable++;
      continue;
    }
    const actual = await (customPicker(field, session.entry.family) ?
      browser.pickerValues(field.node, field.node.attrs['aria-expanded'] !== 'true').then(values => values.at(-1)) :
      browser.readField(field.node)).catch(() => undefined);
    const matched = isDeepStrictEqual(actual, value) || typeof actual === 'string' &&
      (typeof value === 'string' && clean(actual) === clean(value) || typeof value === 'number' && actual === String(value));
    evidence.push({ ref: refOf(field.node), label: field.label, expected: value, actual, matched });
    if (!matched) reasons.push(field.label + ' (' + refOf(field.node) + ') needs the expected value. Read it back after editing.');
  }
  if (step) {
    const marked = session.observed.nodes.filter(node => node.visible && node.attrs['aria-current'] === 'step');
    const candidates = marked.length ? marked : session.observed.nodes.filter(node => node.visible &&
      (/^h[1-6]$/.test(node.tag) || node.attrs.role === 'heading' ||
      node.attrs.role === 'tab' && node.attrs['aria-selected'] === 'true'));
    const matched = candidates.some(node => targetName(node.attrs['aria-label'] || textOf(node)) === targetName(step));
    evidence.push({ step, matched });
    if (!matched) reasons.push('The current view does not show the expected step "' + step + '". Check hopper_snapshot.');
  }
  if (preview) {
    const candidates = session.observed.nodes.filter(node => node.visible &&
      (/^h[1-6]$/.test(node.tag) || ['dialog', 'heading', 'region'].includes(node.attrs.role) || node.tag === 'dialog'));
    const match = candidates.find(node => targetName(node.attrs['aria-label'] || textOf(node)) === targetName(preview));
    evidence.push({ preview, matched: Boolean(match), ...(match && { ref: refOf(match) }) });
    if (!match) reasons.push('The current view does not show the expected preview "' + preview + '". Use hopper_snapshot.');
  }
  if (unavailable) reasons.push(unavailable + (unavailable === 1 ? ' requested field is' : ' requested fields are') +
    ' unavailable on this step. Check field values while their step is visible. To verify the current step separately, pass its visible name as step.');
  return { claim, status: reasons.length ? 'unknown' : 'done', evidence, guard: {
    safetyVerified: audit.verified, writesReleased: audit.writesReleased,
  },
    ...(reasons.length && { reason: reasons.join(' ').slice(0, 700) }) };
}
