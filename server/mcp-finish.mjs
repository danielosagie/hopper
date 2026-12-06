import { isDeepStrictEqual } from 'node:util';
import { clean, textOf } from '../src/observe.mjs';
import { refOf, targetName } from '../src/mcp-targets.mjs';
import { badRequest } from './errors.mjs';

const fieldKinds = new Set(['dropdown', 'text', 'textarea', 'toggle', 'choice']);
const scalar = value => ['string', 'number', 'boolean'].includes(typeof value);

export function finishInput(input) {
  const { fields = [], step } = input;
  if (!Array.isArray(fields) || fields.length > 24 || !fields.every(field => {
    if (!field || !scalar(field.value)) return false;
    const { id, ref, label } = field;
    return [id, ref, label].filter(value => value !== undefined).length === 1 &&
      (Number.isSafeInteger(id) && id > 0 || typeof ref === 'string' && /^n\d+$/.test(ref) ||
        typeof label === 'string' && label.trim() && label.length <= 200);
  }) || step !== undefined && (typeof step !== 'string' || !step.trim() || step.length > 200)) {
    throw badRequest('Use fields with one id, ref or label and its expected value, or name the expected current step.');
  }
}

export async function verifyCompletion(session, input, audit, browser) {
  finishInput(input);
  const { fields = [], step } = input;
  const controls = session.controls.filter(field => field.visible && fieldKinds.has(field.kind) && !field.commit);
  const evidence = [];
  const reasons = [];
  if (!audit.verified || audit.writesReleased > 0) reasons.push('The browser guard cannot attest to a dry finish.');
  if (!fields.length && !step) reasons.push('Supply the fields or current step required by the task.');
  for (const { id, ref, label, value } of fields) {
    const matches = controls.filter(field => id !== undefined ? field.id === id : ref !== undefined ?
      refOf(field.node) === ref : targetName(field.label) === targetName(label));
    const [field] = matches;
    if (matches.length !== 1) {
      const candidates = matches.map(match => refOf(match.node)).slice(0, 6);
      reasons.push((label ?? ref ?? id) + (candidates.length ? ' matches ' + candidates.join(', ') + '. Specify one ref.' :
        ' cannot be read in the current step. Use hopper_see to check the page.'));
      continue;
    }
    const actual = await browser.readField(field.node).catch(() => undefined);
    const matched = isDeepStrictEqual(actual, value) ||
      typeof actual === 'string' && (typeof value === 'string' && clean(actual) === clean(value) ||
        typeof value === 'number' && actual === String(value));
    evidence.push({ ref: refOf(field.node), label: field.label, expected: value, actual, matched });
    if (!matched) reasons.push(field.label + ' (' + refOf(field.node) + ') needs the expected value. Read it back after editing.');
  }
  if (step) {
    const marked = session.observed.nodes.filter(node => node.visible && node.attrs['aria-current'] === 'step');
    const candidates = marked.length ? marked :
      session.observed.nodes.filter(node => node.visible && (/^h[1-6]$/.test(node.tag) || node.attrs.role === 'heading'));
    const matched = candidates.some(node => targetName(node.attrs['aria-label'] || textOf(node)) === targetName(step));
    evidence.push({ step, matched });
    if (!matched) reasons.push('The current view does not show the expected step "' + step + '". Check hopper_see.');
  }
  return { status: reasons.length ? 'unknown' : 'done', evidence,
    ...(reasons.length && { reason: reasons.join(' ').slice(0, 700) }) };
}
