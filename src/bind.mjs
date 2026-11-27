import { clean, parents, textOf } from './observe.mjs';
import { inventory } from './prove.mjs';

const kinds = new Set(['text', 'dropdown', 'toggle', 'choice', 'file']);
const normalized = value => clean(value).toLowerCase().replace(/[*✱∗]+\s*$/, '').trim();
const words = value => normalized(String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '));
const aliases = {
  first: /^(?:(?:legal|preferred) )?(?:first|given)(?: name)?$/,
  last: /^(?:(?:legal|preferred) )?(?:last|family|sur)(?: name)?$/,
  full: /^(?:your |legal )?(?:full )?name$/,
  email: /^(?:your |primary )?e ?mail(?: address)?$/,
  phone: /^(?:(?:your|cell|mobile|contact) )?(?:phone|mobile)(?: number)?$/,
  location: /^(?:(?:current|your|candidate) )?location$|^where (?:are you (?:currently )?(?:located|based)|do you (?:currently )?live)\??$/,
  city: /^(?:current )?city$|^location \(city\)$|^in what cit(?:y|ies) are you available to work/,
  state: /^(?:current )?state(?:\/province)?$/,
  country: /^country(?: of residence)?$|^please select the country where you currently reside\.?$|^(?:what|which) country (?:are you based in|do you (?:currently )?(?:reside|live) in)\??$/,
  postal: /^(?:zip|postal)(?: code)?$/,
  linkedin: /^(?:your )?linked ?in(?: (?:profile|url|link|profile url))?$/,
  github: /^git ?hub(?: (?:profile|url|link))?$/,
  website: /^(?:(?:your|personal|other) )?(?:website|portfolio)(?: (?:url|link))?$/,
  company: /^(?:current|most recent) (?:company|employer|organization)$|^org$|^who is your current or previous employer\?$/,
  cover: /^cover letter$|^additional (?:information|comments)$/,
  authorized: /\b(?:authori[sz](?:ed|ation)|eligib\w*|right) (?:legally )?to work\b|\blegal right to work\b/,
  sponsor: /\b(?:require|need|seek)\b.*\bsponsor(?:ship)?\b/,
  relocate: /\b(?:willing|open|able) to relocate\b/,
  source: /^(?:please (?:tell us )?)?how did you (?:first )?(?:hear (?:about|of)|find)\b|^source$/,
  consent: /^(?:i (?:agree|consent|acknowledge|understand)|do you (?:agree|consent|acknowledge))\b.*\bprivacy\b/,
  salary: /^(?:what (?:is|are) (?:your|the) )?(?:salary expectations?|desired salary|expected (?:annual )?(?:salary|compensation))\??$/,
  availability: /^(?:when can you (?:start|begin)|notice period)\??$/,
  years: /^years of experience\??$/,
  title: /^(?:listing )?title$|^what are you selling\?/,
  description: /^(?:listing )?description$|^describe it!/,
  price: /^(?:listing )?price$/,
  category: /^(?:listing )?category$/,
  condition: /^(?:item )?condition$/,
  sku: /^sku$/,
  date: /^(?:pick |select )?(?:a )?date[.\s]*$/,
};

const autoKeys = {
  'given-name': 'first', 'family-name': 'last', name: 'full', email: 'email', tel: 'phone',
  'address-level2': 'city', 'address-level1': 'state', country: 'country', 'country-name': 'country',
  'postal-code': 'postal', organization: 'company',
};
const accountField = /^search$|^search (?:jobs|site)|verification code|captcha|password|passcode|honeypot|\btrap\b/i;
const unansweredQuestion = /^(?:if (?:yes|no)\b|why (?:do you|are you|would you)|explain (?:in a paragraph|how)|highest education|what (?:experience do you|makes you|is your (?:current or previous|current|previous|preferred) (?:job |position )?title|university did you)|have you ever (?:been employed|worked) (?:for|at|by)|school|degree|graduation date|university|do you opt.in)\b/i;
const personalDisclosure = /\b(?:gender|ethnicity|veteran|disability|latino|transgender|sexual orientation|race)\b/i;
const findKey = label => Object.keys(aliases).find(key => aliases[key].test(label));

export function compatible(field, key, data) {
  if (!Object.hasOwn(data, key) || data[key] == null) return false;
  if (field.kind === 'file') return ['resume', 'photo'].includes(key);
  if (['resume', 'photo'].includes(key)) return false;
  if (field.kind === 'toggle') return typeof data[key] === 'boolean' || /^(yes|no)$/i.test(data[key]);
  return !Array.isArray(data[key]) && typeof data[key] !== 'object';
}

function rule(field, entry, data) {
  const { node, kind, question, label } = field;
  const a = node.attrs;
  let key = field.fixtureKey;
  if (!key && kind === 'file' && !/cover|letter|autofill/i.test([question, a.name, field.group].join(' '))) {
    if (/résumé|resume|curriculum vitae|\bcv\b/i.test(question) ||
      entry.family === 'greenhouse' && /resume/i.test(a.id ?? '')) key = 'resume';
  }
  if (!key && kind !== 'file') {
    const names = [a['data-vv-name'], a.name, a.id].map(words);
    // A literal question takes priority over a generic answer-key match.
    const text = words(question || label);
    const auto = (a.autocomplete ?? '').split(/\s+/).at(-1);
    key = findKey(text) || autoKeys[auto] || (a.type === 'email' ? 'email' : a.type === 'tel' ? 'phone' : undefined);
    if (!key && !/[?]/.test(question)) key = names.map(findKey).find(Boolean);
  }
  return key && compatible(field, key, data) ? key : undefined;
}

const questionBlock = node => [...parents(node.parent)].slice(0, 6).find(p =>
  /(?:form-question|application-question|application-field|application-question-block|field-entry|fieldEntry|application-field|field-wrapper|^field$)/i.test(
    [p.attrs.class, p.attrs['data-testid']].filter(Boolean).join(' ')));
function questionTitle(block, node) {
  const excludes = new Set(parents(node));
  const children = block?.children.flatMap(child => [child, ...child.children]) ?? [];
  return children.find(child => !excludes.has(child) &&
    (child.tag === 'label' && child.attrs.for === node.attrs.id ||
      /^(?:legend|h[1-6])$/.test(child.tag) ||
      /(?:label|title|question)[-_ ]?(?:text|heading|title)|field-label|application-label/i.test(child.attrs.class ?? '')));
}

export function bindingFields(entry, controls, nodes, data) {
  const expected = inventory(entry, nodes);
  const references = new Map(expected.flatMap(field => field.nodes.map(node => [node, field])));
  const fixture = Boolean(entry.fixture && entry.family === 'offline' || entry.family === 'custom');
  const inForm = controls.some(c => c.form && ['file', 'text', 'dropdown'].includes(c.kind));
  const byRadio = new Map();
  const dropdowns = new Set(controls.filter(c => c.kind === 'dropdown' && !c.popup).map(c => c.node));
  const result = [];
  for (const control of controls) {
    if (!kinds.has(control.kind) || control.commit || control.popup) continue;
    const { node, backing, label, group, kind } = control;
    const a = node.attrs;
    const reference = references.get(backing ?? node);
    if (fixture && !reference || inForm && !control.form && !reference) continue;
    if (accountField.test(label) || accountField.test(a.name ?? '') || kind === 'file' && /autofill/i.test(group)) continue;
    if (kind !== 'file' && [...parents(node.parent)].some(parent => dropdowns.has(parent))) continue;
    if (entry.family === 'greenhouse') {
      if (kind === 'text' && /^react-select-/.test(a.id ?? '')) continue;
      if (kind === 'toggle' && [...parents(node.parent)].some(p => /option|menu/i.test(p.attrs.role ?? '') ||
        /select[-_](?:menu|option)|flyout|checkbox-list/i.test(p.attrs.class ?? ''))) continue;
    }
    const block = questionBlock(node);
    const title = textOf(questionTitle(block, node));
    const checkboxQuestion = kind === 'toggle' && /^(?:please select|select all|which .*\?|what .*\?)/i.test(group) && group !== label;
    const radio = a.type === 'radio' || a.role === 'radio' ? a.name || reference?.group : checkboxQuestion ? group : undefined;
    const radioKey = radio && node.frame + ':' + radio;
    const listQuestion = kind === 'toggle' && [...parents(node.parent)].find(p =>
      p.attrs.role === 'group' && p.attrs['aria-labelledby']);
    const listTitle = listQuestion?.attrs?.['aria-labelledby'];
    const groupLabel = listTitle && textOf(nodes.find(n => n.frame === node.frame && n.attrs.id === listTitle));
    const question = radio ? title || (checkboxQuestion ? group : reference?.label) || label :
      label && !/^(?:type your response|attach|input|form__text)$/i.test(label) ? label : title || reference?.label || label;
    if (entry.family === 'greenhouse' && kind === 'toggle' && /^[a-z]{2,3}$/i.test(a.value ?? '') && title) continue;
    if (kind === 'toggle' && groupLabel && groupLabel !== question && !checkboxQuestion) continue;
    if (entry.family === 'greenhouse' && kind === 'text' && !['tel', 'email'].includes(a.type)) {
      const duplicate = controls.some(c => c.kind === 'dropdown' && c.node.frame === node.frame &&
        c.id < control.id && control.id - c.id <= 2 && normalized(c.label) === normalized(label));
      const related = [...parents(node.parent)].slice(0, 4).some(p => p.children.some(child => dropdowns.has(child)));
      if (duplicate || related && !a.name) continue;
    }
    const required = reference?.required || 'required' in a || a['aria-required'] === 'true' ||
      /[*✱∗]\s*$|\(required\)\s*$/i.test(title || question);
    const prior = byRadio.get(radioKey);
    if (prior) {
      prior.choices.push(control);
      prior.required ||= Boolean(required);
      continue;
    }
    const field = { ...control, kind: checkboxQuestion ? 'choice' : kind, question: clean(question),
      required: Boolean(required), choices: [control],
      reference, fixtureKey: fixture ? reference?.key : undefined };
    field.rule = rule(field, entry, data);
    const hardSkip = personalDisclosure.test(field.question) || unansweredQuestion.test(field.question) ||
      kind === 'file' && /cover letter|autofill/i.test(field.question + ' ' + group);
    if (hardSkip) field.rule = field.required ? { 'needs-answer': field.question } : 'skip';
    if (radioKey) byRadio.set(radioKey, field);
    result.push(field);
  }
  return { fields: result, expected };
}

export function validateBinding(field, binding, data) {
  if (typeof binding === 'string' && binding !== 'skip' && compatible(field, binding, data)) return binding;
  if (binding === 'skip' && !field.required) return binding;
  if (field.required && (binding === 'needs-answer: ' + field.question || binding?.['needs-answer'] === field.question)) {
    return { 'needs-answer': field.question };
  }
}
