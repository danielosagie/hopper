import { readControl } from '../extension/dispatch.js';
import { readFiles } from '../extension/file-policy.js';
export { readControl } from '../extension/dispatch.js';
import { clean, parents } from './observe.mjs';

const formats = {
  location: { 'San Francisco, California, United States': ['San Francisco, CA', 'San Francisco', 'San Francisco, California',
    'San Francisco, CA, United States', 'San Francisco, CA, USA'] },
  state: { California: ['CA'] },
  country: { 'United States': ['US', 'USA', 'United States of America'] },
  source: { 'Company website': ['Company careers page', 'Careers website', 'Company Website / Careers Page', 'Career Site', 'Company Careers Site'] },
};
const normalized = value => clean(value).toLowerCase().replace(/[’]/g, "'").replace(/\s*\*\s*$/, '');

const usRegions = Object.fromEntries(('AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|' +
  'CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|' +
  'IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|' +
  'MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|' +
  'NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|' +
  'RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|' +
  'WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming').toLowerCase().split('|').map(row => row.split(':')));
const fullUsLocation = value => {
  const parts = normalized(value).split(/,\s*/);
  if (parts.length !== 3 || !/^(?:us|usa|united states(?: of america)?)$/.test(parts[2])) return;
  return parts[0] + ',' + (usRegions[parts[1]] ?? parts[1]);
};

export function variants(key, value, company) {
  if (key === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-');
    return [value, `${m}/${d}/${y}`, `${+m}/${+d}/${y}`];
  }
  return [value, ...(Object.hasOwn(formats[key] ?? {}, value) ? formats[key][value] : []),
    ...(key === 'source' && normalized(value) === 'company website' && company ?
      ['website', 'careers', 'careers page', 'careers site', 'career site'].map(suffix => company + ' ' + suffix) : []),
    ...(key === 'consent' && typeof value === 'boolean' ? value ? ['Yes', 'I agree', 'I acknowledge', 'I consent', 'I understand'] :
      ['No', 'I do not agree', 'I do not consent'] : [])];
}

export function matches(key, asked, actual, family, company) {
  if (asked === undefined || actual == null) return false;
  if (key === 'resume' || key === 'photo') return Array.isArray(actual) && actual.length === 1 && actual[0] === asked;
  if (key === 'phone') {
    const number = clean(actual);
    const expected = clean(asked);
    const digits = number.replace(/\D/g, '');
    const expectedDigits = expected.replace(/\D/g, '');
    if (!expectedDigits) return false;
    if (number.startsWith('+') && !expected.startsWith('+')) return digits === '1' + expectedDigits;
    return digits === expectedDigits || !expected.startsWith('+') && digits === '1' + expectedDigits;
  }
  if (key === 'price' || key === 'salary') {
    return clean(actual) !== '' && /^[$€£\d.,\s]+$/.test(actual) && Number(actual.replace(/[$€£,\s]/g, '')) === Number(asked);
  }
  if (key === 'condition' && family === 'offline') {
    const short = asked.replace(/^Used\s*-\s*/, '');
    if (normalized(actual) === normalized(short)) return true;
  }
  if (typeof actual === 'boolean' && /^(?:yes|no)$/i.test(asked)) return actual === /^yes$/i.test(asked);
  if (['authorized', 'sponsor', 'relocate'].includes(key) && /^(?:yes|no)$/i.test(asked)) {
    const text = normalized(actual);
    return text === normalized(asked) || text.startsWith(normalized(asked) + ',') ||
      key === 'authorized' && /^i am (?:legally )?authorized(?: to work)?$/.test(text) && /^yes$/i.test(asked) ||
      key === 'relocate' && /^(?:i am )?(?:open to relocating|willing to relocate)$/.test(text) && /^yes$/i.test(asked) ||
      key === 'sponsor' && /^(?:no sponsorship required|i do not require sponsorship)$/.test(text) && /^no$/i.test(asked);
  }
  if (key === 'location') {
    const expected = fullUsLocation(asked) ??
      (['lever', 'greenhouse'].includes(family) ? fullUsLocation(asked + ', USA') : undefined);
    if (expected !== undefined && expected === fullUsLocation(actual)) return true;
  }
  if (key === 'country' && asked === 'United States' && /^(?:united states\s*)?(?:\(\+1\)|\+1)$/i.test(actual)) return true;
  if (key === 'country' && family === 'greenhouse' && actual === 'United States +1' &&
      /^(?:United States|US|USA)$/i.test(asked)) return true;
  if (key === 'source' && normalized(asked) === 'company website' &&
    /^company website \([^()]+ careers\)$/i.test(normalized(actual))) return true;
  if (key === 'consent' && asked === true &&
    /^(?:i (?:agree|understand|acknowledge|consent)|yes,? i (?:agree|understand|acknowledge|consent))\b.*\b(?:will be processed|processing)\b.*\b(?:candidate |applicant )?privacy policy\b/i.test(normalized(actual))) return true;
  if (typeof asked === 'boolean' && typeof actual === 'boolean') return actual === asked;
  return variants(key, asked, company).some(value => normalized(value) === normalized(actual));
}

export function cityLocation(city, data) {
  const locality = clean(city);
  if (!locality) return;
  if (clean(data?.location).toLowerCase().startsWith(locality.toLowerCase() + ',')) return data.location;
  const state = clean(data?.state);
  const country = clean(data?.country);
  if (state && country) return [locality, state, country].join(', ');
}

const dispatchWorld = 'fc-dispatch';
const isolatedWorlds = new WeakMap();

export function trackDispatchWorlds(session) {
  if (isolatedWorlds.has(session)) return;
  const worlds = new Map();
  isolatedWorlds.set(session, worlds);
  session.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.name === dispatchWorld && context.auxData?.type === 'isolated') {
      worlds.set(context.auxData.frameId, context.id);
    }
  });
  session.on('Runtime.executionContextDestroyed', ({ executionContextId }) => {
    for (const [frame, id] of worlds) if (id === executionContextId) worlds.delete(frame);
  });
  session.on('Runtime.executionContextsCleared', () => worlds.clear());
}

export async function onNode(node, fn, args = [], { isolated = false } = {}) {
  const { session, backend } = node;
  const executionContextId = isolated ? isolatedWorlds.get(session)?.get(node.frame) ??
    (await session.send('Page.createIsolatedWorld', { frameId: node.frame, worldName: dispatchWorld })).executionContextId : undefined;
  if (session.callNode) return session.callNode(backend, executionContextId, fn.toString(), args);
  const { object } = await session.send('DOM.resolveNode', { backendNodeId: backend,
    ...(executionContextId === undefined ? {} : { executionContextId }) });
  try {
    const result = await session.send('Runtime.callFunctionOn', {
      objectId: object.objectId, functionDeclaration: fn.toString(),
      arguments: args.map(value => ({ value })), returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? 'Browser evaluation failed');
    return result.result.value;
  } finally {
    session.send('Runtime.releaseObject', { objectId: object.objectId }).catch(() => {});
  }
}


const patterns = [
  ['first', /^(?:first|given)\s*name\b/], ['last', /^(?:last|family|sur)\s*name\b/],
  ['full', /^(?:full\s*)?name$|^your (?:full )?name|^full name/], ['email', /\be-?mail\b/],
  ['phone', /\b(?:phone|mobile)(?: number)?\b/], ['linkedin', /linked\s*in/], ['github', /github/],
  ['company', /^(?:current|most recent)\s*(?:company|employer|organization)|^org$/],
  ['resume', /\b(?:résumé|resume|curriculum vitae|cv)\b/], ['cover', /cover letter|additional information|additional comments/],
  ['authorized', /authori[sz](?:ed|ation)\s+to\s+work|right to work|legal(?:ly)?\s+eligib|legal right/],
  ['sponsor', /\bsponsor(?:ship)?\b/], ['relocate', /\brelocat/], ['source', /how did you (?:hear|find)|^source$/],
  ['city', /^city\b/], ['state', /^state\b/], ['country', /^country\b/], ['postal', /^(?:postal|zip)\b/],
  ['location', /^(?:current |your )?location\b|(?:where are you|where do you)\s+(?:currently )?(?:located|based|live)/],
  ['website', /portfolio|^website|^personal (?:site|url)|other website/],
  ['salary', /salary expectation|expected annual salary|expected compensation|desired salary/],
  ['availability', /when can you (?:start|begin)|notice period/], ['years', /how many years|^years of experience/],
];

const rawText = (node, depth = 4) => !node || depth < 0 || /^(input|select|option|textarea)$/.test(node.tag) ? '' :
  node.type === 3 ? node.text : node.children.map(child => rawText(child, depth - 1)).join(' ');

function targets(entry, nodes) {
  const by = predicate => nodes.filter(predicate);
  const attr = (name, value) => node => node.attrs[name] === value;
  const nativeUpload = type => node => node.tag === 'input' && node.attrs.type === 'file' && (node.attrs.accept || '').startsWith(type);
  const byLabel = value => node => node.tag === 'label' && clean(rawText(node)) === value;
  if (entry.id === 'offline-facebook') return [
    ['title', by(node => node.tag === 'input' && byLabel('Title')(node.parent ?? { attrs: {} }))],
    ['price', by(node => node.tag === 'input' && byLabel('Price')(node.parent ?? { attrs: {} }))],
    ['description', by(node => node.tag === 'textarea')], ['category', by(attr('id', '_r_2a_'))],
    ['condition', by(attr('id', '_r_2g_'))], ['sku', by(node => node.tag === 'input' && byLabel('SKU')(node.parent ?? { attrs: {} }))],
    ['photo', by(nativeUpload('image/'))],
  ];
  if (entry.id === 'offline-poshmark') return [
    ['title', by(attr('data-vv-name', 'title'))], ['price', by(attr('data-vv-name', 'listingPrice'))],
    ['description', by(attr('data-vv-name', 'description'))],
    ...['category', 'condition'].map(key => [key, by(node => node.attrs.class === 'dropdown__selector' && node.parent?.attrs['data-key'] === key)]),
    ['photo', by(attr('id', 'img-file-input'))],
  ];
  if (entry.id === 'custom-select2') return [['state', by(node => node.tag === 'select' && node.attrs.class?.includes('js-example-basic-single'))]];
  if (entry.id === 'custom-jqueryui') return [['date', by(attr('id', 'datepicker'))]];
  if (entry.id === 'custom-flatpickr') return [['date', by(node => node.tag === 'input' && /(?:^|\s)flatpickr-input(?:\s|$)/.test(node.attrs.class ?? '')).slice(0, 1)]];
  return null;
}

function jobTargets(nodes) {
  const result = [];
  const index = new Map(nodes.filter(n => n.attrs.id).map(n => [n.frame + ':' + n.attrs.id, n]));
  const labels = new Map(nodes.filter(n => n.tag === 'label' && n.attrs.for).map(n => [n.frame + ':' + n.attrs.for, n]));
  for (const n of nodes) {
    const a = n.attrs;
    if (!(/^(input|select|textarea)$/.test(n.tag) || 'contenteditable' in a || ['combobox', 'radiogroup'].includes(a.role)) ||
      ['hidden', 'password', 'button', 'submit', 'reset', 'image'].includes(a.type) ||
      'disabled' in a || 'readonly' in a && !/date|combobox/i.test(a.role ?? a.class ?? '')) continue;
    if (!n.visible && !['file', 'checkbox', 'radio'].includes(a.type) && n.tag !== 'select') continue;
    const wrap = [...parents(n.parent)].find(p => p.tag === 'label');
    const fieldset = [...parents(n.parent)].find(p => p.tag === 'fieldset');
    const legend = fieldset?.children.find(p => p.tag === 'legend');
    const linked = (a['aria-labelledby'] ?? '').split(/\s+/).map(part => rawText(index.get(n.frame + ':' + part))).join(' ');
    const question = n.tag === 'input' && ['radio', 'checkbox'].includes(a.type) ? rawText(legend) : '';
    const adjacent = n.parent?.children.find(p => p !== n && /(?:label|question|field-title)/i.test(p.tag + ' ' + (p.attrs.class ?? '')));
    const label = clean(question || rawText(labels.get(n.frame + ':' + a.id)) || rawText(wrap) ||
      clean(linked) || a['aria-label'] || rawText(adjacent) || a.placeholder || a['data-automation-id'] || a.name || a.id);
    const simplified = normalized(label).replace(/[_-]/g, ' ').replace(/^.*\[([^\]]+)\].*$/, '$1');
    const source = clean(a.name || a.id).replace(/[_-]/g, ' ');
    const exact = patterns.find(([, re]) => re.test(simplified)) ?? patterns.find(([, re]) => re.test(source));
    let key = exact?.[0];
    if (a.type === 'file') key = /cover|letter/i.test(label + source) ? undefined : 'resume';
    if (a.type === 'checkbox' && /privacy|acknowledge|terms|consent/i.test(label)) key = 'consent';
    if (n.tag === 'textarea' && !key && /comment/i.test(source)) key = 'cover';
    if (n.tag === 'input' && ['email', 'tel'].includes(a.type)) key = a.type === 'tel' ? 'phone' : 'email';
    const required = 'required' in a || a['aria-required'] === 'true' || /\*$/.test(label);
    if (!key && !required) continue;
    const group = a.type === 'radio' && a.name;
    const existing = group && result.find(field => field.group === group && field.nodes[0].frame === n.frame);
    if (existing) existing.nodes.push(n);
    else result.push({ key, label: label || source, nodes: [n], group, required });
  }
  return result;
}

function kind(node, key) {
  const a = node?.attrs ?? {};
  if (['photo', 'resume'].includes(key) || a.type === 'file') return 'file upload';
  if (key === 'date' || ['date', 'datetime-local'].includes(a.type)) return 'date picker';
  if (a.type === 'radio' || a.role === 'radiogroup') return 'radio group';
  if ('contenteditable' in a) return 'rich text';
  if (['category', 'condition', 'state'].includes(key) && node?.tag !== 'select' || a.role === 'combobox') return 'custom dropdown';
  if (node?.tag === 'select') return 'native dropdown';
  if (a.type === 'checkbox') return 'toggle';
  if (node?.tag === 'input' || node?.tag === 'textarea') return 'text';
  return 'other';
}

export function inventory(entry, nodes) {
  const specific = targets(entry, nodes);
  return (specific ? specific.map(([key, nodes]) => ({ key, nodes, label: key, required: true })) : jobTargets(nodes))
    .map(field => ({ ...field, kind: kind(field.nodes[0], field.key) }));
}

const axRole = entry => entry?.role && !/^(?:generic|none|presentation|StaticText|group|LabelText)$/i.test(entry.role);

export function coverage(fields, controls, ax) {
  return fields.map(({ key, label, kind, nodes, required }) => {
    const candidates = nodes.flatMap(n => ax?.get(n.session)?.get(n.backend) ?? []);
    const ids = controls.filter(c => nodes.some(n => (c.backing ?? c.node).backend === n.backend && c.node.session === n.session))
      .map(c => c.id);
    return { key, label, kind, required, ids, present: nodes.length > 0,
      noRole: nodes.length > 0 && !candidates.some(axRole),
      noName: nodes.length > 0 && !candidates.some(c => axRole(c) && c.name),
    };
  });
}

export async function prove(entry, expected, data) {
  return Promise.all(expected.map(async field => {
    const asked = field.asked ?? (field.key ? data[field.key] : undefined);
    if (field.kind === 'file upload' && asked !== undefined) {
      const live = await Promise.all(field.nodes.map(node => onNode(node, readFiles).catch(() => null)));
      const file = field.file;
      const onPageFiles = live.flatMap(files => files ?? []);
      const changed = onPageFiles.length > 0 && (onPageFiles.length !== 1 ||
        onPageFiles[0].name !== asked || onPageFiles[0].size !== file?.expected.size);
      const match = file?.state === 'selected-not-sent' && file.expected.name === asked && !changed;
      const held = onPageFiles.length === 1 && onPageFiles[0].name === asked && onPageFiles[0].size === file?.expected.size;
      const { id, key, label, required, kind } = field;
      return { id, key, label, required, kind, asked, onPage: (changed ? onPageFiles : file?.files ?? onPageFiles).map(item => item.name),
        match, level: match ? 'site-shown' : held ? 'held' : undefined, state: match ? 'selected-not-sent' : 'unproven', file,
        reason: match ? undefined : changed ? 'file differs' : !file?.files.length ? 'file selection missing' :
          !file.ui ? 'site selection UI missing' : 'file differs' };
    }
    const values = await Promise.all(field.nodes.map(node => onNode(node, readControl)
      .then(value => ({ value })).catch(error => ({ error: String(error) }))));
    const selected = field.group && values.map((item, i) => typeof item.value === 'boolean'
      ? item.value ? field.choiceLabels?.[i] : null : item.value).filter(value => value != null);
    let onPage = selected ? selected.length <= 1 ? selected[0] : selected :
      values.length <= 1 ? values[0]?.value : values.map(item => item.value);
    let match = matches(field.key, asked, onPage, entry.family, entry.company) ||
      field.key === 'city' && matches('location', cityLocation(asked, data), onPage, entry.family);
    if (field.key === 'source' && field.sourceDetail && /^other$/i.test(onPage)) {
      const detail = await onNode(field.sourceDetail, readControl).catch(() => null);
      match ||= matches(field.key, asked, detail, entry.family, entry.company);
      onPage = { option: onPage, detail };
    }
    const reason = match ? undefined : asked === undefined ? 'no supplied answer' : !field.nodes.length ? 'control missing' :
      values.some(item => item.error) ? 'read failed' : Array.isArray(onPage) && field.kind !== 'file upload' ? 'ambiguous field' : 'value differs';
    const { id, key, label, required, kind } = field;
    return { id, key, label, required, kind, asked, onPage: onPage ?? null, match, reason };
  }));
}
