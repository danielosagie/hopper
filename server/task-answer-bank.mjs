import { createHash } from 'node:crypto';

const text = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const optionText = value => text(value).replace(/^decline to self[- ]identify$/, 'decline to self identify');
const plain = value => text(value).replace(/[\s?*:✱∗]+$/u, '').trim();
const questions = [
  ['gender', /^(?:gender|gender identity|what (?:is your gender(?: identity)?|gender do you identify as))$/],
  ['race', /^(?:race|race and ethnicity|race or ethnicity|what is your race)$/],
  ['ethnicity', /^(?:ethnicity|are you hispanic(?: or|\/)? latino)$/],
  ['veteran', /^(?:veteran status|protected veteran status|are you a (?:protected )?veteran)$/],
  ['disability', /^(?:disability status|do you (?:have|live with) a disability)$/],
  ['pronouns', /^(?:(?:what are your |preferred )?pronouns)$/],
  ['preferred-name', /^(?:preferred (?:first )?name|preferred name \| what would you like us to call you)$/],
  ['employer-source', /^(?:please (?:tell|let) us (?:know )?)?how did you (?:first )?hear about us$/],
  ['posting-source', /^(?:please (?:tell|let) us (?:know )?)?(?:(?:how|where) did you (?:first )?hear|how you (?:first )?heard) about this (?:job|role|opportunity|position)$/],
];
const us = '(?:the )?(?:united states|u\\.?s\\.?(?:a\\.?)?)';
const authorized = new RegExp('^are you (?:legally )?authori[sz]ed to work in ' + us + '$');
const sponsorship = new RegExp('^(?:(?:do|will) you (?:now or in the future )?|do you now or will you in the future )(?:require|need) (?:employment |visa |immigration )?sponsorship (?:to work )?in ' + us + '$');

export function bankQuestion(question) {
  const value = plain(question);
  if (authorized.test(value)) return 'authorized-us';
  if (sponsorship.test(value)) return 'sponsorship-us';
  return questions.find(([, pattern]) => pattern.test(value))?.[0];
}

export function bankOptions(options = []) {
  return options.filter(option => !/^(?:(?:please )?select|choose)(?: an? option|\s*\.{3}|…)?$/i.test(option.trim()));
}

export function bankKey({ question, kind, type, options }) {
  const name = bankQuestion(question);
  const choices = bankOptions(options).map(optionText).sort();
  if (!name || !['text', 'dropdown', 'choice', 'toggle'].includes(kind) ||
      ((kind === 'choice' || kind === 'dropdown') && (!choices.length || new Set(choices).size !== choices.length))) return;
  const shape = kind === 'choice' && type === 'checkbox' ? 'multi-choice' :
    kind === 'choice' || kind === 'dropdown' ? 'single-choice' : kind;
  const inputType = kind === 'text' ? (type || 'text') : kind === 'toggle' ? (type || 'checkbox') : '';
  return JSON.stringify([name, shape, inputType, choices]);
}

export function profileKey(id, email) {
  if (id) return 'id:' + id;
  if (typeof email === 'string' && /^[^\s@]+@[^\s@]+$/.test(email.trim())) {
    return 'email:' + createHash('sha256').update(text(email)).digest('hex');
  }
}

export function bankEntry(group, value) {
  const key = bankKey(group);
  if (key) return [key, { question: group.question, kind: group.kind, type: group.type, options: group.options, value }];
}

export function bankAnswer(bank, control, options) {
  const key = bankKey({ question: control.question, kind: control.kind,
    type: (control.backing ?? control.node)?.attrs.type, options });
  const answer = key && bank.get(key);
  if (!answer) return;
  if (!options.length) return { value: answer.value, options };
  const selected = options.find(option => optionText(option) === optionText(answer.value));
  if (selected !== undefined) return { value: selected, options };
}
