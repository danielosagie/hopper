import { createHash } from 'node:crypto';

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
      const key = JSON.stringify([global ? null : application.id, need.identity, (need.options ?? []).map(normalize).sort()]);
      const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
      if (!groups.has(id)) groups.set(id, { id, question: need.question, kind: need.kind, type: need.type, options: need.options, occurrences: [] });
      const group = groups.get(id);
      group.occurrences.push({ applicationId: application.id, company: application.company, title: application.title,
        question: need.question, step: need.step, identity: need.identity, required: need.required });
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

export function taskFieldAnswers(answers, step, version) {
  return {
    explicitAnswer: answers?.length ? (control, fields) => {
      const identity = controlQuestion(control, version).identity;
      const answer = answers.find(answer => answer.step === step && answer.identity === identity);
      if (answer && fields.filter(field => controlQuestion(field, version).identity === identity).length === 1) return answer.value;
    } : undefined,
    questionDetails: (control, field) => ({ ...controlQuestion(control, version), asked: field.asked,
      explicit: field.key === 'task_question' || undefined }),
    inspectOptions: control => control?.kind === 'dropdown' && common.test(control.question),
  };
}
