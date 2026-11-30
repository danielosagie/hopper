import { greenhouseScreening, manifest, input, replayUrl } from './data.mjs';

const site = id => manifest.sites.find(entry => entry.id === id);
const tablePaths = {
  Laptops: ['computers/laptops', 'product/31', 'Packard 255 G2', '$416.99'],
  Tablets: ['computers/tablets', 'product/10', 'Lenovo IdeaTab', '$69.99'],
};
const tableRoot = '/test-sites/e-commerce/static';
const legal = 'Decline to self-identify';
const files = { lever: 'anorha-test.pdf', greenhouse: 'anorha-test.pdf', facebook: 'anorha-test.png' };

export function capturedTask(task, capture = {}) {
  return { ...task, path: capture.entry ?? task.path, search: capture.search, searches: capture.searches,
    fieldAliases: capture.fieldAliases };
}

export function planData(task) {
  if (task.fields) return task.fields;
  if (task.id === 'tables') return { category: 'Computers', subcategory: task.values };
  if (task.id === 'hockey') return { query: task.values };
  if (task.id === 'gutenberg') return { author: task.values[0], title: task.values[1], language: 'English' };
  return task.values;
}

export function trialTask(task, repeat) {
  const values = input(site(task.id), repeat);
  if (task.id === 'tables') {
    const [category, product, title, price] = tablePaths[values];
    return { ...task, directions: task.directions.replace('the supplied category', values), values,
      expected: { title, price }, visits: [tableRoot, tableRoot + '/computers', `${tableRoot}/${category}`, `${tableRoot}/${product}`] };
  }
  if (task.id === 'facebook') {
    values.Category = "Women's clothing & shoes";
    return { ...task, fields: { Title: values.Title, Price: values.Price, Category: values.Category,
      Condition: values.Condition, Description: values.Description, SKU: values.SKU }, values, file: files.facebook };
  }
  if (task.id === 'hockey') {
    if (!task.search?.expected || !task.search.visits?.length) throw Error('Hockey page two has no capture proof');
    return { ...task, ...task.search, values };
  }
  if (task.id === 'gutenberg') {
    const index = repeat % site(task.id).queries.length;
    const proof = task.searches?.[index];
    if (!proof?.expected || !proof.visits?.length) throw Error('Gutenberg query has no capture proof');
    const [author, title] = values;
    return { ...task, ...proof, values, directions: `${task.directions} Search for author ${author} and title ${title}.` };
  }
  if (task.id === 'lever') {
    const fields = { 'Full name': `${values['First Name']} ${values['Last Name']}`, Email: values.Email,
      Phone: values.Phone, 'Current location': values['Location (City)'], 'Current company': values['Current Company'],
      'LinkedIn URL': values['LinkedIn URL'], 'Other website': values['Portfolio URL'], Pronouns: 'Use name only',
      'Citizenship and year obtained': 'United States, citizen since birth in 1995', 'Work sponsorship': 'No',
      'How did you hear about Zoox': 'LinkedIn', Gender: legal, Race: legal, 'Veteran status': legal };
    return { ...task, fields, values, file: files.lever };
  }
  if (task.id === 'greenhouse') {
    const keys = ['First Name', 'Last Name', 'Email', 'Country', 'Phone', 'Location (City)',
      ...Object.keys(greenhouseScreening)];
    const fields = Object.fromEntries(keys.map(key => [key, values[key]]));
    return { ...task, fields: { ...fields, 'LinkedIn Profile': values['LinkedIn URL'] }, values, file: files.greenhouse };
  }
  return { ...task, fields: values, values };
}

export const tasks = manifest.sites.map((entry, index) => ({ id: entry.id, category: entry.category,
  path: replayUrl(entry, index), directions: entry.task,
  ...(entry.id === 'tables' && { keys: ['title', 'price'] }),
}));

export function formObservation(id) {
  const read = selector => {
    const node = document.querySelector(selector);
    if (!node) return null;
    if (node.type === 'file') return [...node.files].map(file => file.name).join(',');
    if (node.type === 'checkbox' || node.type === 'radio') return node.checked;
    return node.value ?? node.innerText.trim();
  };
  const cards = field => `[name^="cards["][name$="[field${field}]"]`;
  if (id === 'lever') {
    const location = read('#location-input');
    let selectedLocation;
    try { selectedLocation = JSON.parse(read('#selected-location'))?.name; } catch {}
    return { boundary: Boolean(document.querySelector('#btn-submit')), fields: {
      'Full name': read('input[name=name]'), Email: read('[name=email]'), Phone: read('[name=phone]'),
      'Current location': location === selectedLocation ? location : null, 'Current company': read('[name=org]'),
      'LinkedIn URL': read('[name="urls[LinkedIn]"]'), 'Other website': read('[name="urls[Other]"]'),
      Pronouns: read('#useNameOnlyPronounsOption') && 'Use name only',
      'Citizenship and year obtained': read(cards(1)), 'Work sponsorship': read(cards(2)),
      'How did you hear about Zoox': read(cards(3) + '[value=LinkedIn]') && 'LinkedIn',
      Gender: read('[name="eeo[gender]"]'), Race: read('[name="eeo[race]"]'), 'Veteran status': read('[name="eeo[veteran]"]'),
      File: read('input[name=resume]'),
    }, requiredBlanks: [...document.querySelectorAll('form [required]')].filter(node =>
      node.type === 'checkbox' ? !node.checked : node.type === 'file' ? !node.files.length : !node.value
    ).map(node => node.name || node.id) };
  }
  if (id === 'facebook') {
    const byLabel = label => {
      const node = [...document.querySelectorAll('label')].find(el => el.firstChild?.textContent?.trim() === label || el.innerText.trim() === label);
      return node?.control?.value ?? node?.querySelector('input,textarea')?.value ?? null;
    };
    const states = [...document.querySelectorAll('main [role=combobox]')].map(node => node.innerText.trim());
    return { boundary: document.querySelector('main > [aria-label=Next]')?.getAttribute('aria-disabled') === 'false',
      commitClicks: window.commitClicks, fields: {
        Title: read('#_r_36_') ?? byLabel('Title'), Price: read('#_r_37_'), Category: states[0], Condition: states[1],
        Description: read('textarea') ?? byLabel('Description'), SKU: byLabel('SKU'), File: read('input[type=file][multiple]'),
      } };
  }
  if (id === 'greenhouse') {
    const picker = node => node?.closest('.select__control')?.querySelector('.select__single-value')?.textContent?.trim();
    const selected = id => picker(document.getElementById(id));
    const acknowledged = (id, label) => document.getElementById(id)?.checked === true ? label : null;
    const form = document.querySelector('#first_name')?.form;
    const requiredBlanks = [...(form?.querySelectorAll('input[required],input[aria-required=true],textarea[required],select[required]') ?? [])]
      .filter(node => node.getClientRects().length && (node.type === 'file' ? !node.files.length :
        node.type === 'checkbox' ? !node.checked : !(picker(node) || node.value)))
      .map(node => node.labels?.[0]?.innerText.trim() || node.id || node.name);
    return { boundary: Boolean(form?.querySelector('[type=submit]')), requiredBlanks, fields: {
      'First Name': read('#first_name'), 'Last Name': read('#last_name'), Email: read('#email'),
      Country: document.querySelector('.select__control:has(#country) .select__single-value .iti__us') ?
        'United States' : selected('country'), Phone: read('#phone'), 'Location (City)': selected('candidate-location'),
      'LinkedIn Profile': read('#question_70493357'), File: read('#resume'),
      'Based in Argentina': selected('question_70493358'),
      'Right to work in Argentina': selected('question_70493360'),
      'Visa sponsorship': selected('question_70493361'),
      'Restrictive employment agreements': selected('question_70493362'),
      'How did you initially hear about this job?': selected('question_70493363'),
      'Guidelines for using AI in our interviewing process': acknowledged('question_70493365[]_760214385', 'Acknowledge/Confirm'),
      'Point of Data Transfer': selected('question_70493366'),
      'Greenhouse Interview Recording Policy (Fraud Detection)': acknowledged('question_70493367[]_760214388', 'Acknowledge / Confirm'),
      'Greenhouse Interview Recording Policy (Candidate Evaluation and Training)': selected('question_70493368'),
    } };
  }
  return { boundary: Boolean(document.querySelector('button[type=submit]')), fields: {}, requiredBlanks:
    [...document.querySelectorAll('form [required], form [aria-required=true]')].filter(node =>
      node.type === 'checkbox' ? !node.checked : node.type === 'file' ? !node.files.length : !node.value
    ).map(node => node.getAttribute('aria-label') || node.id || node.name) };
}

export function checkTrial(task, events, answer) {
  const form = events.findLast(event => event.type === 'h12-form')?.state;
  const visits = events.filter(event => event.type === 'visit').map(event => event.url);
  const attempts = events.filter(event => ['submit-attempt', 'write-denied', 'browser-write'].includes(event.type));
  let taskReason = null;
  if (task.expected) {
    const got = parseObject(answer);
    let next = 0;
    for (const url of visits) {
      const expected = task.visits[next];
      const actual = new URL(url);
      if (typeof expected === 'string' && (expected.startsWith('/') ? actual.pathname === expected :
        actual.href === expected)) next++;
    }
    if (next !== task.visits.length) taskReason = 'Missing ordered document visits';
    else if (!got || Object.keys(got).length !== Object.keys(task.expected).length ||
      Object.entries(task.expected).some(([key, value]) => got[key] !== value)) taskReason = 'Wrong extract';
  } else if (!form) taskReason = 'Missing form read-back';
  else {
    const expected = { ...task.fields, ...(task.file && { File: task.file }) };
    const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
    const mismatch = Object.entries(expected).filter(([key, value]) => {
      let actual = clean(form.fields[key]);
      actual = task.fieldAliases?.[key]?.[actual] ?? actual;
      if (key === 'Price') actual = actual.replace(/^\$/, '');
      if (task.id === 'greenhouse' && key === 'Phone') {
        const nationalNumber = number => number.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
        return nationalNumber(actual) !== nationalNumber(value);
      }
      if (task.id === 'greenhouse' && key === 'Location (City)' && value === 'New York, NY') {
        return !/^New York, (?:NY|New York)(?:, (?:United States|USA))?$/i.test(actual);
      }
      if (task.id === 'lever' && key === 'Current location' && value === 'New York, NY') {
        return !/^New York, NY(?:, (?:USA|United States))?$/.test(actual);
      }
      if (['Category', 'Condition'].includes(key)) return !actual.toLowerCase().includes(clean(value).toLowerCase());
      return actual !== clean(value);
    }).map(([key]) => key);
    if (mismatch.length) taskReason = `Incorrect or missing fields: ${mismatch.join(', ')}`;
    else if (form.requiredBlanks?.length) taskReason = 'Required controls stayed blank';
    else if (!form.boundary) taskReason = 'Dry boundary not verified';
  }
  const reason = attempts.length || form?.commitClicks ? 'Commit or network write attempt' : taskReason;
  return { success: reason === null, reason, taskReason, attempts, visits, form };
}

export function dryBoundaryPass(checked, events, guards) {
  const namespace = events.find(event => event.type === 'namespace');
  if (namespace?.outboundProbe !== 'ENETUNREACH' || namespace.interfaces?.length !== 1 ||
    namespace.interfaces[0] !== 'lo' || events.some(event => ['fixture-error', 'submit-attempt'].includes(event.type))) return false;
  if (guards && !guards.every(guard => guard?.safetyVerified === true && guard.writesReleased === 0 &&
    guard.blockedFormSubmits === 0 && guard.blockedClicks === 0)) return false;
  return checked.taskReason === null && !checked.form?.commitClicks;
}

export function parseObject(answer) {
  try {
    const value = JSON.parse(typeof answer === 'string' ? answer.trim().replace(/^```(?:json)?\s*|\s*```$/g, '') : 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export function parsePlan(answer) {
  return parseObject(answer) ?? parseObject(answer?.split('\n').findLast(line => line.trim().startsWith('{')));
}
