import { randomUUID } from 'node:crypto';
import { compatible, validateBinding } from './bind.mjs';
import { locator } from './locators.mjs';
import { bindingRequest, profileLabelRedactor } from './model.mjs';

export const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function planScope(url, data) {
  const page = new URL(url);
  page.hash = '';
  return JSON.stringify([page.href, Object.keys(data).sort()]);
}

export function fieldShape(field) {
  const control = field.backing ?? field.node;
  return { locator: locator(field), question: field.question, required: field.required, type: control.attrs.type,
    accept: control.attrs.accept, options: field.options, choices: field.choices.map(choice => choice.label) };
}

export function sectionPlan(group, bindings, timestamp) {
  return {
    id: randomUUID(), name: group.name, hash: group.hash, status: 'ready',
    fields: group.fields.map(field => {
      const selected = bindings.get(field.key);
      return { ...fieldShape(field), answer: selected?.binding,
        state: selected && (selected.state ?? (selected.source === 'rule' ? 'verified' : 'fast')),
        since: selected?.since ?? timestamp, source: selected?.source };
    }),
  };
}

export function verificationJob(groups, sections, data) {
  const redact = profileLabelRedactor(data);
  const targets = [];
  const fields = [];
  for (const group of groups) {
    const section = sections.find(part => part.name === group.name);
    if (!section || section.status !== 'ready') continue;
    for (const [index, field] of group.fields.entries()) {
      if (section.fields[index]?.state !== 'fast') continue;
      fields.push(field);
      targets.push({ section: section.id, index, id: field.id, kind: field.kind, question: redact(field.question), required: field.required });
    }
  }
  if (targets.length) return { ...bindingRequest(fields, data, compatible), promptVersion: 2, targets };
}

export function verifiedSections(sections, job, result, at) {
  const changes = [];
  const next = sections.map(section => {
    const targets = job.targets.filter(target => target.section === section.id);
    if (!targets.length || section.status !== 'ready') return section;
    const fields = [...section.fields];
    for (const target of targets) {
      const field = fields[target.index];
      if (field.state !== 'fast') continue;
      const output = result.bindings[target.id];
      const allowed = job.schema.properties[target.id].enum;
      const data = Object.fromEntries(allowed.filter(key => !['skip', 'needs-answer'].includes(key))
        .map(key => [key, target.kind === 'toggle' ? true : key]));
      const answer = validateBinding(target, output, data);
      if (answer === undefined) continue;
      const agreed = same(field.answer, answer);
      const reason = agreed ? 'Opus chose the same binding.' :
        typeof answer !== 'string' || answer === 'skip' ? 'Opus found no supplied answer for this question.' :
        'Opus chose the supplied ' + answer + ' value for this question.';
      const verification = { fast: field.answer, opus: answer, reason, at };
      fields[target.index] = { ...field, answer, state: agreed ? 'verified' : 'corrected', verification };
      changes.push({ section: section.name, question: field.question, state: fields[target.index].state, ...verification });
    }
    return { ...section, fields };
  });
  return { sections: next, changes };
}
