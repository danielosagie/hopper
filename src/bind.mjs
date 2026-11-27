import { clean, parents, textOf } from './observe.mjs';
import { inventory } from './prove.mjs';

const kinds = new Set(['text', 'dropdown', 'toggle', 'choice', 'file']);
const normalized = value => clean(value).toLowerCase().replace(/[*✱∗]+\s*$/, '').trim();
const words = value => normalized(String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '));
const aliases = {
  first: /^(?:(?:legal|preferred) )?(?:first|given)(?: name)?$|^preferred name$/,
  last: /^(?:(?:legal|preferred) )?(?:last|family|sur)(?: name)?$/,
  full: /^(?:your |legal )?(?:full )?name$/,
  email: /^(?:your |primary )?e ?mail(?: address)?$/,
  phone: /^(?:(?:your|cell|mobile|contact) )?(?:phone|mobile)(?: number)?$/,
  location: /^(?:(?:current|your|candidate) )?location$|^where (?:are you (?:currently )?(?:located|based)|do you (?:currently )?live)\??$/,
  city: /^(?:current )?city$|^location \(city\)$/,
  state: /^(?:current )?state(?:\/province)?$/,
  country: /^country(?: of residence)?$|^please select the country where you currently reside\.?$|^(?:what|which) country (?:are you based in|do you (?:currently )?(?:reside|live) in)\??$/,
  postal: /^(?:zip|postal)(?: code)?$/,
  linkedin: /^(?:(?:link to )?your )?linked ?in(?: (?:profile|url|link|profile url))?$|^would you like to include your linkedin profile, personal website or blog\?$/,
  github: /^(?:link to your )?git ?hub(?: (?:profile|url|link))?$|^if you have a portfolio, github, or other project showcases, please share a link below\.$/,
  website: /^(?:(?:your|personal|other) )?(?:website|portfolio)(?: (?:url|link))?$/,
  company: /^(?:current|most recent) (?:company|employer|organization)$|^org$|^who is your current or previous employer\?$|^please provide the name of your current \(or most recent\) company$/,
  cover: /^cover letter$|^additional (?:information|comments)$/,
  authorized: /\b(?:authori[sz](?:ed|ation)|eligib\w*|right) (?:legally )?to work\b|\blegal right to work\b/,
  sponsor: /\b(?:require|need|seek)\b.*\bsponsor(?:ship)?\b/,
  relocate: /\b(?:willing|open|able) to relocat(?:e|ing)\b/,
  source: /^(?:please (?:tell us )?)?(?:how|where) did you (?:first )?(?:hear (?:about|of)|learn about|find)\b|^source$|^please tell us how you heard about this opportunity\.$/,
  consent: /^(?:i (?:agree|consent|acknowledge|understand)|do you (?:agree|consent|acknowledge)|by selecting)\b.*\bcandidate privacy policy\b|^airbnb candidate privacy policy$/,
  salary: /^(?:what (?:is|are) (?:your|the) )?(?:salary expectations?|desired salary|expected (?:annual )?(?:salary|compensation))\??$/,
  availability: /^(?:when (?:can you (?:start|begin)|is the earliest you (?:can|could|would want to) start)|notice period|available from)\b/,
  years: /^(?:years of (?:[a-z]+ )?experience\b|how many years of (?:[a-z]+ ){0,3}experience\b)/,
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
const personalDisclosure = /\b(?:gender|ethnicity|ethnicities|ethnic group|veteran|disability|latino|transgender|sexual orientation|race|pronouns?|demographic data|military status|lgbtq)\b/i;
const separateAnswer = /\b(?:you selected in (?:in )?your previous response)\b|^(?:do you require work authorization|in what cities are you available to work|from where do you intend to work|how many years of relevant, post college work experience|what is your expected compensation range|please review and acknowledge|please provide your full legal name as it appears|if other, please specify)\b|^(?:i acknowledge|acknowledge\/confirm|i confirm i have read the above\.)$/i;
const findKey = label => Object.keys(aliases).find(key => aliases[key].test(label));
const membershipQuestion = /\b(?:based|located|living|live|reside)\s+in\s+(?:any|one)\s+of\s+(?:the\s+)?(?:following|these)\s+(?:countries|states|cities|locations)\b/i;
const authorizationBasis = /\b(?:describes your work authorization|basis of your work authorization)\b/i;
const employerQuestion = /\b(?:security clearance|non-compete|non-solicitation|ai policy for application|open to working (?:in[- ]person|in (?:our|the) office)|have you ever interviewed)\b/i;
const differentFact = /^address\s*[*✱∗]*$|\b(?:export control|(?:country|countries) of citizenship|major field of study|legal name \(if different|which location are you applying for|address from which you plan on working|country where this role is based)\b/i;
const screeningQuestion = /^(?:discipline|which university|language skills?|what is your (?:age range|highest level of education|preferred work location)|are you (?:currently located in|a resident of)|are you (?:open|prepared|willing) to work(?:ing)?(?: in[- ]person| in (?:the|our|an?) office))\b/i;
const optIn = /\b(?:opt (?:in|out)|ai notetakers?|(?:sms|text messages)|share my resume and contact information)\b/i;
const privacy = /\b(?:privacy (?:policy|notice)|processing (?:of )?(?:my |your )?personal data)\b/i;
const workJurisdiction = /\b(?:in|for) (?:the )?(UK|United Kingdom|EU|European Union|Canada|Australia|Ireland|Germany|France|India)\b/i;
const questionKeys = new Set(['source', 'authorized', 'sponsor', 'relocate', 'availability', 'years', 'cover']);
const resumeLabel = /résumé|resume|curriculum vitae|\bcv\b/i;
const separateFile = /cover[-_ ]*letter|autofill/i;
const unclearQuestion = /^(?:select|yes|no|field \d+)$|^learn more\b/i;

export function compatible(field, key, data) {
  if (!Object.hasOwn(data, key) || data[key] == null) return false;
  const question = words(field.question);
  if (Object.hasOwn(aliases, key) && field.fixtureKey !== key &&
      [employerQuestion, differentFact, screeningQuestion].some(pattern => pattern.test(field.question))) return false;
  if (Object.hasOwn(aliases, key) && unclearQuestion.test(question)) return false;
  if (questionKeys.has(key) && field.fixtureKey !== key && !aliases[key].test(question) &&
    !(key === 'authorized' && authorizationBasis.test(question))) return false;
  if (key === 'consent' && field.fixtureKey !== key && (!privacy.test(question) && !aliases.consent.test(question) || optIn.test(question))) return false;
  if (key === 'authorized' && data.country) {
    const country = workJurisdiction.exec(question)?.[1];
    if (country && words(country) !== words(data.country) &&
        !(words(country) === 'uk' && words(data.country) === 'united kingdom')) return false;
  }
  if (['location', 'city', 'state', 'country'].includes(key) && membershipQuestion.test(field.question)) return false;
  if (authorizationBasis.test(field.question) && (key !== 'authorized' || /^(?:yes|no|true|false)$/i.test(data[key]))) return false;
  if (field.kind === 'file') {
    if (separateFile.test([field.question, field.node.attrs.id, field.node.attrs.name, field.reference?.label].join(' '))) return false;
    if (key === 'resume' && field.ambiguousFile) return false;
    return ['resume', 'photo'].includes(key) && (key === 'resume' || !field.reference?.key || field.reference.key === key);
  }
  if (['resume', 'photo'].includes(key)) return false;
  if (field.kind === 'toggle') return typeof data[key] === 'boolean' || /^(yes|no)$/i.test(data[key]);
  const options = field.kind === 'choice' ? field.choices?.map(choice => choice.label) : field.kind === 'dropdown' ? field.options : [];
  if (options?.some(label => /^yes\b/i.test(label)) && options.some(label => /^no\b/i.test(label)) &&
      !/^(?:yes|no|true|false)$/i.test(data[key])) return false;
  return !Array.isArray(data[key]) && typeof data[key] !== 'object';
}

function rule(field, entry, data) {
  const { node, kind, question, label } = field;
  const a = node.attrs;
  let key = field.fixtureKey;
  if (!key && kind === 'file' && !/cover|letter|autofill/i.test([question, a.name].join(' '))) {
    if (resumeLabel.test(question) ||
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

const questionBlock = node => [...parents(node.parent)].slice(0, 8).find(p =>
  /(?:form-question|application-question|field-entry|fieldEntry|field-wrapper|^field$)/i.test(
    [p.attrs.class, p.attrs['data-testid']].filter(Boolean).join(' ')));
const otherSourceDetail = /^if (?:you selected )?other[, :]+please specify(?: your source)?[.:]?$/i;

function fileLabel(node, question) {
  if (resumeLabel.test(question) || separateFile.test(question)) return question;
  for (const parent of [...parents(node.parent)].slice(0, 5)) {
    if (parent.tag === 'form') break;
    const text = textOf(parent);
    if (resumeLabel.test(text) && separateFile.test(text)) break;
    if (/^(?:upload |attach )?(?:résumé|resume|curriculum vitae|cv)\b/i.test(text)) return 'Resume';
    if (/^(?:upload |attach )?cover[- ]letter\b/i.test(text)) return 'Cover letter';
  }
  return question;
}

function attachSourceDetails(fields) {
  for (const field of fields) {
    if (field.kind !== 'choice' || !aliases.source.test(words(field.question))) continue;
    const block = questionBlock(field.node);
    const siblings = block?.parent?.children.filter(node => node.type === 1);
    const next = siblings?.[siblings.indexOf(block) + 1];
    if (!next) continue;
    const candidates = fields.filter(detail => detail.kind === 'text' && detail.visible &&
      detail.form === field.form && detail.node.frame === field.node.frame &&
      otherSourceDetail.test(normalized(detail.question)) && questionBlock(detail.node) === next);
    if (candidates.length === 1) field.sourceDetail = candidates[0].node;
  }
}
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
    if (accountField.test(label) || accountField.test(a.name ?? '')) continue;
    if (kind === 'text' && a.contenteditable === 'false') continue;
    if (kind === 'file' && [...parents(node)].some(n => /ashby-application-form-autofill/.test(n.attrs.class ?? ''))) continue;
    if (kind !== 'file' && [...parents(node.parent)].some(parent => dropdowns.has(parent))) continue;
    if (entry.family === 'greenhouse') {
      if (kind === 'text' && (/^react-select-/.test(a.id ?? '') || /\brequiredInput\b/.test(a.class ?? ''))) continue;
      if (kind === 'toggle' && [...parents(node.parent)].some(p => /option|menu/i.test(p.attrs.role ?? '') ||
        /select[-_](?:menu|option)|flyout|checkbox-list/i.test(p.attrs.class ?? ''))) continue;
    }
    const block = questionBlock(node);
    const titleNode = questionTitle(block, node);
    const title = textOf(titleNode);
    const checkboxQuestion = kind === 'toggle' && /^(?:please select|select all|which .*\?|what .*\?)/i.test(group) && group !== label;
    const groupedCheckbox = kind === 'toggle' && title && title !== label && (
      entry.family === 'lever' && /application-question.*custom-question/.test(block?.attrs.class ?? '') ||
      entry.family === 'ashby' && /checkbox-(?:group|list)/.test([...parents(node)].slice(0, 5).map(n => n.attrs.class).join(' ')));
    const radio = a.type === 'radio' || a.role === 'radio' ? a.name || reference?.group :
      groupedCheckbox ? block.backend : checkboxQuestion ? group : undefined;
    const radioKey = radio && node.frame + ':' + radio;
    const listQuestion = kind === 'toggle' && [...parents(node.parent)].find(p =>
      p.attrs.role === 'group' && p.attrs['aria-labelledby']);
    const listTitle = listQuestion?.attrs?.['aria-labelledby'];
    const groupLabel = listTitle && textOf(nodes.find(n => n.frame === node.frame && n.attrs.id === listTitle));
    const messagingChoice = entry.family === 'ashby' && /^(?:smsConsent|whatsAppConsent)$/.test(a.name ?? '');
    const question = messagingChoice ? label : (kind === 'file' && /^attach$/i.test(label) && reference?.label) ||
      (radio ? title || (checkboxQuestion ? group : reference?.label) || label :
      title && ['lever', 'ashby'].includes(entry.family) ? title :
      label && !/^(?:type your response|start typing\.{3}|attach|input|form__text)$/i.test(label) ? label : title || reference?.label || label);
    if (entry.family === 'greenhouse' && kind === 'toggle' && /^[a-z]{2,3}$/i.test(a.value ?? '') && title) continue;
    if (kind === 'toggle' && groupLabel && groupLabel !== question && !checkboxQuestion) continue;
    if (entry.family === 'greenhouse' && kind === 'text' && !['tel', 'email'].includes(a.type)) {
      const duplicate = controls.some(c => c.kind === 'dropdown' && c.node.frame === node.frame &&
        c.id < control.id && control.id - c.id <= 2 && normalized(c.label) === normalized(label));
      const related = [...parents(node.parent)].slice(0, 4).some(p => p.children.some(child => dropdowns.has(child)));
      if (duplicate || related && !a.name) continue;
    }
    const required = reference?.required || 'required' in a || a['aria-required'] === 'true' ||
      /[*✱∗]\s*$|\(required\)\s*$/i.test(title || question) ||
      /_required_/.test(titleNode?.attrs.class ?? '') ||
      entry.family === 'lever' && [...parents(node.parent)].slice(0, 4).some(p => /\brequired-field\b/.test(p.attrs.class ?? ''));
    const prior = byRadio.get(radioKey);
    if (prior) {
      prior.choices.push(control);
      prior.required ||= Boolean(required);
      continue;
    }
    const field = { ...control, kind: checkboxQuestion || groupedCheckbox ? 'choice' : kind,
      question: clean(kind === 'file' ? fileLabel(node, question) : question),
      required: Boolean(required), choices: [control],
      reference, fixtureKey: fixture ? reference?.key : undefined };
    if (kind === 'file' && !field.fixtureKey && !resumeLabel.test([field.question, a.id, a.name].join(' '))) {
      field.ambiguousFile = controls.some(other => other !== control && other.kind === 'file' && other.form === control.form);
    }
    field.rule = rule(field, entry, data);
    const fileExcluded = kind === 'file' && separateFile.test([field.question, a.id, a.name].join(' '));
    const hardSkip = messagingChoice || optIn.test(field.question) || membershipQuestion.test(field.question) ||
      personalDisclosure.test(field.question) || unansweredQuestion.test(field.question) || separateAnswer.test(field.question) || fileExcluded;
    if (hardSkip) field.rule = field.required ? { 'needs-answer': field.question } : 'skip';
    if (radioKey) byRadio.set(radioKey, field);
    result.push(field);
  }
  if (entry.family === 'lever') attachSourceDetails(result);
  return { fields: result, expected };
}

export function validateBinding(field, binding, data) {
  if (typeof binding === 'string' && binding !== 'skip' && compatible(field, binding, data)) return binding;
  if (binding === 'skip' && !field.required) return binding;
  if (field.required && (binding === 'needs-answer' || binding === 'needs-answer: ' + field.question || binding?.['needs-answer'] === field.question)) {
    return { 'needs-answer': field.question };
  }
}
