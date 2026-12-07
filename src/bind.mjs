import { clean, parents, textOf } from './observe.mjs';
import { inventory } from './prove.mjs';

const kinds = new Set(['text', 'dropdown', 'toggle', 'choice', 'file']);
const normalized = value => clean(value).toLowerCase().replace(/\s*\(required\)\s*$/i, '').replace(/[*✱∗]+\s*$/, '').trim();
const words = value => normalized(String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '));
const aliases = {
  first: /^(?:legal )?(?:first|given)(?: name)?$/,
  preferredName: /^preferred name$/,
  preferredFirstName: /^preferred (?:first|given)(?: name)?$/,
  preferredLastName: /^preferred (?:last|family)(?: name)?$|^preferred surname$/,
  preferredFullName: /^preferred full name$/,
  last: /^(?:legal )?(?:last|family|sur)(?: name)?$/,
  full: /^(?:your |legal )?(?:full )?name$/,
  email: /^(?:your |primary )?e ?mail(?: address)?$/,
  phone: /^(?:(?:your|cell|mobile|contact) )?(?:phone|mobile|telephone)(?: number)?$/,
  callingCode: /^(?:select )?(?:phone |dialing |dialling )?(?:calling |country |dial |country calling )code(?:\s*:.+)?$/,
  location: /^(?:(?:current|your|candidate) )?location$|^what is your (?:current )?location\??$|^where (?:are you (?:currently )?(?:located|based)|do you (?:currently )?live)\??$/,
  city: /^(?:(?:your|current) )?city(?: of residence)?$|^location \(city\)$/,
  state: /^(?:current )?state(?:\/province)?$/,
  country: /^country(?: of residence)?$|^what is your (?:current )?country of residence\??$|^please select the country where you currently reside\.?$|^(?:what|which) country (?:are you based in|do you (?:currently )?(?:reside|live) in)\??$/,
  postal: /^(?:zip|postal)(?: code)?$/,
  linkedin: /^(?:(?:link to )?your )?linked ?in(?: (?:profile|url|link|profile url))?$|^would you like to include your linked ?in profile, personal website or blog\?$/,
  github: /^(?:link to your )?git ?hub(?: (?:profile|url|link))?$|^if you have a portfolio, github, or other project showcases, please share a link below\.$/,
  website: /^(?:(?:your|personal|other) )?(?:website(?:\s*\/\s*portfolio)?|portfolio)(?: (?:url|link))?$/,
  company: /^(?:current|most recent) (?:company|employer|organization)$|^org$|^who is your current or (?:previous|most recent) employer\?$|^please provide the name of your current \(or most recent\) company$/,
  cover: /^cover letter$|^additional (?:information|comments)$/,
  authorized: /\b(?:authori[sz](?:ed|ation)|eligib\w*|right) (?:legally )?to work\b|\blegal right to work\b/,
  sponsor: /\b(?:require|need|seek)\b.*\bsponsor(?:ship)?\b/,
  relocate: /\b(?:willing|open|able) to relocat(?:e|ing)\b/,
  source: /^(?:please (?:tell us )?)?(?:how|where) did you (?:first )?(?:hear (?:about|of)|learn about|find)\b|^source$|^please tell us how you heard about this opportunity\.$/,
  consent: /^(?:i (?:agree|consent|acknowledge|understand)|do you (?:agree|consent|acknowledge)|by selecting)\b.*\bcandidate privacy policy\b|^airbnb candidate privacy policy$/,
  salary: /^(?:what (?:is|are) (?:your|the) )?(?:salary expectations?|desired salary|expected (?:annual )?(?:salary|compensation))\??$/,
  availability: /^(?:when (?:can you (?:start|begin)|is the earliest you (?:can|could|would want to) start)|notice period|available from)\b/,
  years: /^(?:years of (?:(?:work|professional|industry|total) )?experience|how many years of (?:(?:work|professional|industry|total) )?experience(?: do you have)?|how many years of experience do you have)\??$/,
  title: /^(?:listing )?title$|^what are you selling\?/,
  description: /^(?:listing )?description$|^describe it!/,
  price: /^(?:listing )?price$/,
  category: /^(?:listing )?category$/,
  condition: /^(?:item )?condition$/,
  sku: /^sku$/,
  date: /^(?:pick |select )?(?:a )?date[.\s]*$/,
};

const autoKeys = {
  'given-name': 'first', 'family-name': 'last', name: 'full', email: 'email', tel: 'phone', 'tel-country-code': 'callingCode',
  'address-level2': 'city', 'address-level1': 'state', country: 'country', 'country-name': 'country',
  'postal-code': 'postal', organization: 'company',
};
const accountField = /verification code|captcha|password|passcode|honeypot|\btrap\b/i;
const searchField = /^search$|^search (?:jobs|site)/i;
const unansweredQuestion = /^(?:if (?:yes|no)\b|why (?:do you|are you|would you)|explain (?:in a paragraph|how)|highest education|what (?:experience do you|makes you|is your (?:current or previous|current|previous|preferred) (?:job |position )?title|university did you)|have you ever (?:been employed|worked) (?:for|at|by)|school|degree|graduation date|university|do you opt.in)\b/i;
const personalDisclosure = /\b(?:gender|ethnicity|ethnicities|ethnic group|veteran|disability|latino|transgender|sexual orientation|race|pronouns?|demographic data|military status|lgbtq)\b/i;
const separateAnswer = /\b(?:you selected in (?:in )?your previous response)\b|^(?:do you require work authorization|in what cities are you available to work|from where do you intend to work|how many years of relevant, post college work experience|what is your expected compensation range|please review and acknowledge|please provide your full legal name as it appears|if other, please specify)\b|^(?:i acknowledge|acknowledge\/confirm|i confirm i have read the above\.)$/i;
const findKey = label => aliases.sponsor.test(label) ? 'sponsor' :
  Object.keys(aliases).find(key => aliases[key].test(label));
const membershipQuestion = /\b(?:based|located|living|live|reside)\s+in\s+(?:any|one)\s+of\s+(?:the\s+)?(?:following|these)\s+(?:countries|states|cities|locations)\b/i;
const authorizationBasis = /\b(?:describes your work authorization|basis of your work authorization)\b/i;
const employerQuestion = /\b(?:security clearance|non-compete|non-solicitation|ai policy for application|open to working (?:in[- ]person|in (?:our|the) office)|have you ever interviewed)\b/i;
const differentFact = /^address\s*[*✱∗]*$|\b(?:export control|(?:country|countries) of citizenship|major field of study|legal name \(if different|which location are you applying for|address from which you plan on working|country where this role is based)\b/i;
const screeningQuestion = /^(?:discipline|which university|language skills?|what is your (?:age range|highest level of education|preferred work location)|are you a resident of|are you (?:open|prepared|willing) to work(?:ing)?(?: in[- ]person| in (?:the|our|an?) office))\b/i;
const optIn = /\b(?:opt (?:in|out)|ai notetakers?|(?:sms|text messages)|share my resume and contact information)\b/i;
const privacy = /\b(?:privacy (?:policy|notice)|processing (?:of )?(?:my |your )?personal data)\b/i;
const jurisdictions = 'U\\.?S\\.?A?\\.?|United States(?: of America)?|U\\.?K\\.?|United Kingdom|EU|European Union|Canada|Australia|Ireland|Germany|France|India|Netherlands|Poland|Spain|Portugal|Brazil|Greece|Mexico|Singapore|Japan|China|New Zealand';
const workJurisdiction = new RegExp('\\b(?:in|for) (?:the )?(' + jurisdictions + ')\\b', 'i');
const furtherJurisdiction = new RegExp('^\\.?\\s*(?:[,/&]|\\b(?:or|and)\\b)\\s*(?:(?:or|and|the)\\s+)*(?:' + jurisdictions + ')\\b', 'i');
const roleJurisdiction = /\b(?:country|location|jurisdiction)\b.{0,35}\b(?:applied|applying|position|role|job|prior|previous|selected|based)\b/i;
const residenceJurisdiction = /\b(?:in|for) (?:your country of residence|the country (?:in which|where) you (?:currently )?(?:live|reside))\b/i;
const resumeLabel = /résumé|resume|curriculum vitae|\bcv\b/i;
const documentLabel = /^(?:upload |attach )?(résumé|resume|curriculum vitae|cv|cover[- ]letter)(?![\p{L}\p{M}])/iu;
const separateFile = /cover[-_ ]*letter|autofill|portfolio|transcript|references?|supporting documents?|additional (?:files?|documents?)/i;
const unclearQuestion = /^(?:select(?: an? option|\.\.\.|…)?|choose(?: an? option)?|yes|no|field \d+)$|^learn more\b/i;
const modelLabels = {
  website: /\b(?:link to (?:some of |examples of )?your work|where (?:can we see|is) (?:what you built|your work))\b/i,
  github: /\b(?:link to (?:some of |examples of )?your work|where (?:can we see|is) (?:what you built|your work))\b/i,
  company: /^(?:employer name|name of your (?:current |most recent )?employer)$/,
  authorized: /\b(?:legally eligible|legally entitled|legally allowed) to work\b/,
  availability: /^(?:what is your notice period|when would you be available to start)\??$/,
};
const urlKeys = new Set(['linkedin', 'github', 'website']);
const affirmativeKeys = new Set(['authorized', 'sponsor', 'relocate', 'consent']);
const yesNo = value => typeof value === 'boolean' || /^(?:yes|no)$/i.test(value);
const count = value => /^(?:\d+|\d+\.\d+)$/.test(String(value));
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const city = value => /^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u.test(value) &&
  !/\b(?:street|avenue|boulevard|road|suite|apartment|postal code)\b/i.test(value);
const standardCountry = country => normalized(country).replaceAll('.', '')
  .replace(/^(?:us|usa|united states of america)$/, 'united states').replace(/^uk$/, 'united kingdom');

const countries = new Intl.DisplayNames('en', { type: 'region' });
const countryNames = new Map(['US', 'GB', 'CA', 'AU', 'IE', 'DE', 'FR', 'IN', 'NL', 'PL', 'ES', 'PT', 'BR', 'SG', 'NZ']
  .map(code => [standardCountry(countries.of(code)), code]));
const usStates = new Set(('Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,' +
  'Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,' +
  'Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,' +
  'North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,' +
  'Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming').toLowerCase().split(','));
const countryResidence = /^(?:are you (?:currently )?(?:based|located|living)|do you (?:currently )?(?:live|reside)) in (?:the )?([a-z .]+)\?$/;
const stateResidence = /^do you (?:currently )?(?:live|reside) in one of the following states\?\s*([a-z ,]+)\.?$/;
const phoneCountryPicker = field => aliases.callingCode.test(words(field.question)) &&
  field.node?.attrs.id?.startsWith('country-select-input-');
const usPhone = data => standardCountry(data.country) === 'united states' &&
  (data.callingCode == null || data.callingCode === '+1') &&
  /^(?:\+1)?[2-9]\d{2}[2-9]\d{6}$/.test(clean(data.phone).replace(/[ ()-]/g, ''));

function countryMenu(field) {
  if (field.kind !== 'dropdown' || (field.backing ?? field.node)?.tag !== 'select' ||
      !aliases.location.test(words(field.question)) || field.options?.length < 10) return;
  const options = new Map((field.options ?? []).map(option => [standardCountry(option), option]));
  if ([...countryNames.keys()].filter(name => options.has(name)).length >= 6) return options;
}

function residenceAnswer(field, data) {
  if (!['choice', 'dropdown'].includes(field.kind)) return;
  const selected = countryMenu(field)?.get(standardCountry(data.country));
  if (selected) return { key: 'country', value: selected };
  const question = words(field.question);
  const country = countryResidence.exec(question)?.[1];
  const actual = countryNames.get(standardCountry(data.country));
  const expected = country && countryNames.get(standardCountry(country));
  if (actual && expected) return { key: 'country', value: actual === expected ? 'Yes' : 'No' };
  const list = stateResidence.exec(question)?.[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map(item => item.trim());
  const state = normalized(data.state);
  if (actual === 'US' && usStates.has(state) && list?.length > 1 && list.every(item => usStates.has(item))) {
    return { key: 'state', value: list.includes(state) ? 'Yes' : 'No' };
  }
}

export const taskAnswerKey = 'task_question';

export function answerValue(field, key, data) {
  if (key === taskAnswerKey) return field.taskAnswer;
  const answer = residenceAnswer(field, data);
  if (answer?.key === key && answer) return answer.value;
  if (key === 'phone' && field.phoneCountry && usPhone(data)) {
    const phone = clean(data.phone).replace(/[ ()-]/g, '');
    return phone.startsWith('+1') ? phone : '+1' + phone;
  }
  return data[key];
}

function shapeFits(field, key, value) {
  const type = (field.backing ?? field.node)?.attrs.type;
  const question = words(field.question);
  if (type === 'email' && key !== 'email' || type === 'tel' && !['phone', 'callingCode'].includes(key) ||
      type === 'url' && !urlKeys.has(key) || type === 'number' && !count(value) ||
      type === 'date' && !date(value)) return false;
  if (key === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (key === 'phone') return /^\+?[\d ()-]+$/.test(value) && /^\d{7,15}$/.test(String(value).replace(/\D/g, ''));
  if (key === 'callingCode') return /^\+[1-9]\d{0,2}$/.test(value);
  if (urlKeys.has(key)) {
    const url = URL.parse(value);
    return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  }
  if (key === 'city') return city(value);
  if (key === 'location') return String(value).split(/,\s*/).every(city);
  if (['country', 'state'].includes(key)) return /^[\p{L}\p{M}][\p{L}\p{M} .’'()/&-]*$/u.test(value);
  if (key === 'postal') return /^(?=.{2,12}$)(?=.*\d)[\p{L}\d]+(?:[ -][\p{L}\d]+)?$/u.test(value);
  if (key === 'date') return date(value);
  if (['years', 'salary', 'price'].includes(key)) return count(value);
  if (key === 'availability') {
    if (type === 'date' || /\b(?:start|available) date\b/.test(question)) return date(value);
    return date(value) || /^(?:immediately|asap|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (?:days?|weeks?|months?))$/i.test(value);
  }
  if (affirmativeKeys.has(key) || field.kind === 'toggle') return yesNo(value);
  return true;
}

function sameQuestion(field, key) {
  const question = words(field.question);
  if (Object.hasOwn(aliases, key) && aliases[key].test(question) || Object.hasOwn(modelLabels, key) && modelLabels[key].test(question)) return true;
  if (key === 'consent') return privacy.test(question) && !optIn.test(question) &&
    !/\b(?:terms|future (?:jobs?|opportunities|contact)|can contact me|marketing)\b/.test(question);
  // A caller may supply an employer-specific value keyed by the complete question.
  return !Object.hasOwn(aliases, key) && question !== '' &&
    [words(key), 'favorite ' + words(key)].includes(question);
}

export function compatible(field, key, data) {
  if (key === taskAnswerKey) {
    const value = field.taskAnswer;
    const type = (field.backing ?? field.node)?.attrs.type;
    if (value === undefined || field.kind === 'file' || clean(value) === '') return false;
    if (field.kind === 'toggle') return yesNo(value);
    if (type === 'number') return /^-?\d+(?:\.\d+)?$/.test(String(value));
    if (type === 'date') return date(value);
    if (type === 'email' || type === 'tel') return shapeFits(field, type === 'tel' ? 'phone' : 'email', value);
    if (type === 'url') return shapeFits(field, 'website', value);
    return true;
  }
  if (!Object.hasOwn(data, key) || data[key] == null || !['boolean', 'number', 'string'].includes(typeof data[key]) ||
      typeof data[key] === 'number' && !Number.isFinite(data[key]) || clean(data[key]) === '') return false;
  const question = words(field.question);
  if (field.kind === 'file') {
    const attrs = field.node?.attrs ?? {};
    return key === field.fixtureKey && ['photo', 'resume'].includes(key) || key === 'resume' &&
      resumeLabel.test(field.question) && !separateFile.test([field.question, attrs.id, attrs.name].join(' '));
  }
  if (['resume', 'photo'].includes(key)) return false;
  if (field.fixtureKey !== key) {
    const residence = residenceAnswer(field, data);
    if (residence?.key === key) return true;
    if (countryMenu(field)) return false;
    if (key === 'country' && phoneCountryPicker(field)) return usPhone(data);
    if (!question || unclearQuestion.test(question) || !sameQuestion(field, key) ||
        [employerQuestion, differentFact, screeningQuestion, membershipQuestion, authorizationBasis, separateAnswer].some(pattern => pattern.test(question))) return false;
    if (key === 'consent' && optIn.test(question)) return false;
    if (key === 'authorized' && aliases.sponsor.test(question)) return false;
    if (['authorized', 'sponsor'].includes(key)) {
      const jurisdiction = workJurisdiction.exec(question);
      const country = jurisdiction?.[1];
      const scope = standardCountry(data.workCountry ?? data.country);
      const inResidence = residenceJurisdiction.test(question) && scope === standardCountry(data.country);
      if (!scope || roleJurisdiction.test(question) || /\b(?:unrestricted|without (?:restrictions|limitations))\b/.test(question) ||
          jurisdiction && furtherJurisdiction.test(question.slice(jurisdiction.index + jurisdiction[0].length)) ||
          !(country ? standardCountry(country) === scope : inResidence)) return false;
    }
    if (key === 'relocate' && /\b(?:if (?:not|so)|(?:on site|onsite|metro area)|relocat(?:e|ing) to (?!any of these|one of these))/i.test(question)) return false;
    if (key === 'phone' && field.phoneCountry &&
        standardCountry(field.phoneCountry) !== standardCountry(data.country)) return false;
  }
  const options = field.kind === 'choice' ? field.choices?.map(choice => choice.label) : field.options;
  if (options?.some(label => /^yes\b/i.test(label)) && options.some(label => /^no\b/i.test(label)) && !yesNo(data[key])) return false;
  return shapeFits(field, key, data[key]);
}

function rule(field, entry, data) {
  const { node, kind, question, label } = field;
  const a = node.attrs;
  let key = field.fixtureKey;
  if (!key && kind === 'file' && !separateFile.test([question, a.name].join(' '))) {
    if (resumeLabel.test(question) ||
      entry.family === 'greenhouse' && /resume/i.test(a.id ?? '')) key = 'resume';
  }
  if (!key && kind !== 'file') {
    const names = [a['data-vv-name'], a.name, a.id].map(words);
    // A literal question takes priority over a generic answer-key match.
    const text = words(question || label);
    const auto = (a.autocomplete ?? '').split(/\s+/).at(-1);
    key = residenceAnswer(field, data)?.key || (phoneCountryPicker(field) && usPhone(data) ? 'country' : undefined) ||
      findKey(text) || autoKeys[auto] || (a.type === 'email' ? 'email' : a.type === 'tel' ? 'phone' : undefined);
    if (!key && !/[?]/.test(question)) key = names.map(findKey).find(Boolean);
  }
  return key && compatible(field, key, data) ? key : undefined;
}

const questionBlock = node => [...parents(node.parent)].slice(0, 8).find(p =>
  /(?:form-question|application-question|field-entry|fieldEntry|field-wrapper|form-field|FormField|^field$)/i.test(
    [p.attrs.class, p.attrs['data-testid']].filter(Boolean).join(' ')));
const otherSourceDetail = /^if (?:you selected )?other[, :]+please specify(?: your source)?[.:]?$/i;

function fileLabel(node, question) {
  if (resumeLabel.test(question) || separateFile.test(question)) return question;
  for (const parent of [...parents(node.parent)].slice(0, 5)) {
    if (parent.tag === 'form') break;
    const text = textOf(parent);
    if (resumeLabel.test(text) && separateFile.test(text)) break;
    const document = documentLabel.exec(text)?.[1];
    if (document) return resumeLabel.test(document) ? 'Resume' : 'Cover letter';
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

const editable = /^(?:input|select|textarea|button)$/;
function hasControl(node) {
  return editable.test(node.tag) || /^(?:combobox|listbox|radio|checkbox|textbox|button)$/.test(node.attrs.role ?? '') ||
    node.children.some(hasControl);
}

function nearbyQuestion(node, { attribute, nearbyText, label }) {
  if (attribute && !unclearQuestion.test(words(attribute))) return attribute;
  if (node.tag === 'label' || node.attrs['data-key'] || node.parent?.attrs['data-key'] || findKey(words(label))) return label;
  const ancestry = [...parents(node)];
  for (const [index, parent] of ancestry.slice(1, 9).entries()) {
    if (/^(?:form|section|main|body)$/.test(parent.tag)) break;
    const previous = parent.children.slice(0, parent.children.indexOf(ancestry[index])).findLast(child =>
      child.visible && child.type === 1 && !hasControl(child));
    const prompt = textOf(previous);
    if (prompt.length <= 800 && /\?|^(?:if|please|select all|tell us|state)\b/i.test(prompt) && !unclearQuestion.test(words(prompt))) return prompt;
    const candidates = parent.children.filter(child => child.visible && !ancestry.includes(child) && !hasControl(child) &&
      /^(?:label|legend|h[1-6]|span|p)$/.test(child.tag) && (!child.attrs.for || child.attrs.for === node.attrs.id))
      .map(child => textOf(child)).filter(text => /[\p{L}]/u.test(text) && !unclearQuestion.test(words(text)));
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) break;
  }
  return nearbyText && !unclearQuestion.test(words(nearbyText)) ? nearbyText : label;
}

export function bindingFields(entry, controls, nodes, data, explicitAnswer, { targeted = false } = {}) {
  const expected = inventory(entry, nodes);
  const references = new Map(expected.flatMap(field => field.nodes.map(node => [node, field])));
  const fixture = Boolean(entry.fixture && entry.family === 'offline' || entry.family === 'custom');
  const formFrames = new Set(controls.filter(c => c.visible && c.form && ['file', 'text', 'dropdown'].includes(c.kind))
    .map(c => c.node.frame));
  const byRadio = new Map();
  const dropdowns = new Set(controls.filter(c => c.kind === 'dropdown' && !c.popup).map(c => c.node));
  const result = [];
  const callingCountries = new Map(controls.flatMap(control => {
    const id = control.node.attrs.id;
    const country = /^select country calling code:\s*(.+)$/i.exec(control.label)?.[1];
    return country && id?.startsWith('country-select-') ? [[id.slice('country-select-'.length), country]] : [];
  }));
  for (const control of controls) {
    if (!kinds.has(control.kind) || control.commit || control.popup) continue;
    const { node, backing, label, group, kind } = control;
    const a = node.attrs;
    const reference = references.get(backing ?? node);
    if (!targeted && !reference && (fixture || formFrames.has(node.frame) && !control.form)) continue;
    if (a.type === 'password' || [label, a.name ?? ''].some(value => accountField.test(value) || !targeted && searchField.test(value))) continue;
    if ('disabled' in a || a['aria-disabled'] === 'true' || !control.visible && control.visible !== undefined &&
        kind !== 'file' && !(node.tag === 'select' && reference?.required)) continue;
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
    const anonymousText = kind === 'text' && /^field-\d+$/i.test(a.id ?? '') && (label === a.name || label === a.id);
    const question = messagingChoice ? label : (kind === 'file' && /^attach$/i.test(label) && reference?.label) ||
      (radio ? title || (checkboxQuestion ? group : reference?.label) || label :
      title && ['lever', 'ashby'].includes(entry.family) ? title :
      kind === 'dropdown' || anonymousText ? title && (!control.attribute || unclearQuestion.test(words(label))) ?
        title : nearbyQuestion(node, control) :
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
      reference, fixtureKey: fixture ? reference?.key : undefined, phoneCountry: callingCountries.get(a.id) };
    field.rule = rule(field, entry, data);
    const fileExcluded = kind === 'file' && separateFile.test([field.question, a.id, a.name].join(' '));
    const hardSkip = messagingChoice || optIn.test(field.question) || (membershipQuestion.test(field.question) && !residenceAnswer(field, data)) ||
      personalDisclosure.test(field.question) || unansweredQuestion.test(field.question) || separateAnswer.test(field.question) || fileExcluded;
    if (hardSkip) field.rule = { 'needs-answer': field.question };
    if (radioKey) byRadio.set(radioKey, field);
    result.push(field);
  }
  if (entry.family === 'lever') attachSourceDetails(result);
  if (explicitAnswer) for (const field of result) {
    const answer = explicitAnswer(field, result);
    field.taskAnswer = answer?.value;
    if (answer?.options?.length) field.taskOptions = answer.options;
    if (answer?.exactOption) field.taskExactOption = true;
    if (compatible(field, taskAnswerKey, data)) field.rule = taskAnswerKey;
  }
  return { fields: result, expected };
}

export function validateBinding(field, binding, data) {
  if (field.rule === taskAnswerKey) return taskAnswerKey;
  if (field.rule?.['needs-answer'] !== undefined) return field.rule;
  if (typeof binding === 'string' && binding !== 'skip' && compatible(field, binding, data)) return binding;
  if (typeof field.rule === 'string' && (binding === 'skip' || binding?.['needs-answer'] === field.question)) return field.rule;
  if (binding === 'skip' && !field.required || binding === 'needs-answer' ||
      binding === 'needs-answer: ' + field.question || binding?.['needs-answer'] === field.question) {
    return { 'needs-answer': field.question };
  }
}
