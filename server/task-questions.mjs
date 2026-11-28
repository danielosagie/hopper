import { createHash } from 'node:crypto';
import { bankAnswer, bankKey, bankOptions, bankQuestion } from './task-answer-bank.mjs';

const normalize = text => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const relative = /\b(?:this|our|us|here|role|job|position|company|office|relocat\w*|salary|compensation|pay|permission to work|work authori[sz]\w*|sponsor\w*|privacy|consent|agree|certif\w*|acknowledge|above|below)\b/i;
// Phrasing shared across employers can still refer to a different role or policy.
const common = /\b(?:first name|last name|full name|pronouns|preferred name|email address|phone number|linkedin|github|portfolio|website|gender|ethnicity|race|hispanic|latino|veteran status|disability status|start date|years of (?:professional |software (?:development|engineering) )?experience|legally authori[sz]ed to work in the united states|sponsorship.*(?:united states|u\.s\.))\b/i;

function questionIdentity(question, kind, type, options, version) {
  const shape = JSON.stringify([normalize(question), kind, type ?? '', (options ?? []).map(normalize).sort()]);
  return version === 2 ? createHash('sha256').update(shape).digest('hex') : shape;
}

export function answerable(need) {
  return Boolean(need.identity && (need.asked === undefined || need.explicit) &&
    !/^(?:field(?:[- _]\d+| without a label)|attach|(?:please )?select|type your response|start typing[.…]+|input)$/i.test(need.question));
}

export function groupQuestions(applications) {
  const groups = new Map();
  for (const application of applications) {
    for (const need of application.needs ?? []) {
      if (!answerable(need)) continue;
      const global = common.test(need.question) && (!relative.test(need.question) ||
        /\b(?:legally authori[sz]ed to work in the united states|sponsorship.*(?:united states|u\.s\.))\b/i.test(need.question));
      const reusableKey = bankKey(need);
      const key = reusableKey ?? JSON.stringify([global ? null : application.id, need.identity, (need.options ?? []).map(normalize).sort()]);
      const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
      if (!groups.has(id)) groups.set(id, { id, question: need.question, kind: need.kind, type: need.type, options: need.options, occurrences: [] });
      const group = groups.get(id);
      group.occurrences.push({ applicationId: application.id, company: application.company, title: application.title,
        question: need.question, step: need.step, identity: need.identity, required: need.required, options: need.options });
    }
  }
  return [...groups.values()].sort((a, b) =>
    new Set(b.occurrences.map(row => row.applicationId)).size - new Set(a.occurrences.map(row => row.applicationId)).size ||
    Number(b.occurrences.some(row => row.required)) - Number(a.occurrences.some(row => row.required)) ||
    a.question.localeCompare(b.question));
}

function controlQuestion(control, version) {
  if (!control || control.kind === 'file' || control.kind === 'toggle' && normalize(control.label) !== normalize(control.question)) return {};
  const type = (control.backing ?? control.node)?.attrs.type;
  const options = control.kind === 'choice' ? control.choices.map(choice => choice.label) : control.options;
  return { kind: control.kind, type, identity: questionIdentity(control.question, control.kind, type, options, version) };
}

const usPlace = /(?:^|,\s*)(?:u\.?s\.?a?\.?|united states(?: of america)?)(?:\s*\(remote\))?$|^(?:remote[ -]+(?:us|united states)|(?:us|united states)[ -]+remote)$|,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)$/i;
const usCountry = /^(?:u\.?s\.?a?\.?|united states(?: of america)?)$/i;
const employerPicker = /\b(?:years old|at least 18|relocat\w*|salary|compensation|start date|available to (?:start|begin)|hear about|learn about|find (?:our|this))\b/i;
const roleQuestion = question => {
  const value = normalize(question).replace(/[\s?*:✱∗]+$/gu, '').trim();
  if (/^are you (?:legally )?authori[sz]ed to work in the country (?:for which you are applying|where the job is located)$/.test(value)) return 'authorized';
  if (/^will you now or in the future require sponsorship for employment visa status \(e\.g\., h-1b, etc\.\)$/.test(value)) return 'sponsor';
};

export function taskFieldAnswers(answers = [], step, version, saved = [], scope) {
  const bank = new Map(saved);
  const postingPlaces = scope?.role?.location?.split(/\s*(?:\/|;|\|)\s*/u);
  const usPosting = postingPlaces?.length && postingPlaces.every(place => usPlace.test(place.trim())) &&
    (!scope.role.country || scope.role.country === 'US') && usCountry.test(scope.profile.workCountry ?? scope.profile.country);
  const scopedAnswer = control => {
    if (!usPosting || !['choice', 'dropdown'].includes(control.kind)) return;
    const key = roleQuestion(control.question);
    const value = key && scope.profile[key];
    const wanted = typeof value === 'boolean' ? value ? 'yes' : 'no' : String(value ?? '').toLowerCase();
    const options = optionsFor(control);
    if (options.length !== 2 || !['no', 'yes'].every(choice => options.some(option => normalize(option) === choice))) return;
    const selected = options.find(option => normalize(option) === wanted);
    if (selected !== undefined) return { value: selected };
  };
  const names = new Set(saved.map(([, entry]) => bankQuestion(entry.question)));
  const optionsFor = control => bankOptions(control.kind === 'choice' ? control.choices.map(choice => choice.label) : control.options);
  const needsOptions = control => control.kind === 'dropdown' && !optionsFor(control).length && names.has(bankQuestion(control.question));
  const canInspect = control => control?.kind === 'dropdown' &&
    (common.test(control.question) || bankQuestion(control.question) || employerPicker.test(control.question));
  const captured = new Map();
  return {
    observeAnswerOptions: names.size ? async (fields, actor) => {
      for (const field of fields.filter(needsOptions)) {
        if (captured.has(field.key)) continue;
        const current = await actor.refresh();
        const control = current.find(candidate => candidate.key === field.key);
        const options = control ? await actor.choose(control, undefined, undefined, current, { listOnly: true }).catch(() => []) : [];
        captured.set(field.key, options ?? []);
      }
    } : undefined,
    explicitAnswer: answers.length || names.size || usPosting ? (control, fields) => {
      const identity = controlQuestion(control, version).identity;
      const answer = answers.find(answer => answer.step === step && answer.identity === identity);
      if (answer && fields.filter(field => controlQuestion(field, version).identity === identity).length === 1) {
        if (!answer.clustered || !['choice', 'dropdown'].includes(control.kind)) return { value: answer.value };
        const options = optionsFor(control);
        if ((options.length ? options : answer.options)?.includes(answer.value)) {
          return { value: answer.value, options: answer.options, exactOption: true };
        }
      }
      const scoped = scopedAnswer(control);
      if (scoped && identity && fields.filter(field => roleQuestion(field.question) === roleQuestion(control.question)).length === 1) return scoped;
      const name = bankQuestion(control.question);
      if (!names.has(name) || !identity || fields.filter(field => bankQuestion(field.question) === name).length !== 1) return;
      return bankAnswer(bank, control, optionsFor(control).length ? optionsFor(control) : captured.get(control.key) ?? []);
    } : undefined,
    questionDetails: (control, field) => ({ ...controlQuestion(control, version), asked: field.asked,
      explicit: field.key === 'task_question' || undefined }),
    inspectOptions: canInspect,
  };
}
