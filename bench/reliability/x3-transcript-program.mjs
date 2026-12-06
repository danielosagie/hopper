import { x3Program } from './x3-durable-program.mjs';

// X3 stored tool transcripts before Hopper supported native saved plans.
// Recover bindings from those transcripts and use the X3 widget workflows
// to express equivalent guarded actions without old node IDs or coordinates.

const radioGroups = {
  clearance: ['Standard', 'Restricted'],
  reservation: ['Space only', 'Hosted'],
  handover: ['Remote', 'On site'],
  desk: ['Hold', 'Escalate'],
};
const checklist = ['Inspect', 'Notify', 'Confirm', 'Archive'];

function parseView(line) {
  const node = line.match(/^\+?\s*(n\d+) (?:(\d+) )?(?:(?:guarded|step) )?(button|text|textarea|dropdown|toggle|option|choice|tab) (.+)$/);
  if (!node) return null;
  const [, ref, id, kind, body] = node;
  const [label, value] = body.replace(/ (?:\[.*\]|→ .*)$/, '').split(/ = (.*)/s);
  return { ref, id, kind, label: label.replace(/\s*\*$/, ''), value };
}

function ordered(items, choices) {
  return [...new Set(items.filter(item => choices.includes(item)))];
}

function dayLabel(month, day, year) {
  const date = new Date(month + ' ' + day + ', ' + year + ' UTC');
  if (Number.isNaN(date.getTime())) return undefined;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(date);
  const suffix = Number(day) % 100 >= 11 && Number(day) % 100 <= 13 ? 'th' :
    ['th', 'st', 'nd', 'rd'][Number(day) % 10] ?? 'th';
  return 'Choose ' + weekday + ', ' + month + ' ' + Number(day) + suffix + ', ' + year;
}

function observedDays(value, clicks) {
  const dates = value?.match(/^(\w+) (\d+), (\d{4})\s*[-–]\s*(\w+) (\d+), (\d{4})$/);
  if (dates) {
    const fullMonth = month => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long' })
      .format(new Date(month + ' 1, 2000 UTC'));
    return [dayLabel(fullMonth(dates[1]), dates[2], dates[3]), dayLabel(fullMonth(dates[4]), dates[5], dates[6])];
  }
  const days = [...new Set(clicks.map(({ label }) => label).filter(label => /^Choose \w+, \w+ \d+\w\w, \d{4}$/.test(label)))];
  return days.length === 2 ? days : undefined;
}

function collect(cold) {
  const refs = new Map();
  const ids = new Map();
  const values = new Map();
  const actions = [];
  const views = [];
  const scripts = [];
  let order;
  let checked;

  function record(label, value, index, source, priority) {
    if (!label || value === undefined || value === '' || (values.get(label)?.priority ?? 0) > priority) return;
    values.set(label, { value, index, source, priority });
  }

  for (const [index, call] of cold.trace.entries()) {
    let receipt;
    try { receipt = JSON.parse(call.text); } catch {}
    if (call.name === 'hopper_act') {
      const calls = call.args.actions ?? [call.args];
      for (const [position, proof] of (receipt?.proof ?? []).entries()) {
        const action = calls[position];
        if (!action) continue;
        const ref = String(action.id ?? action.ref ?? proof.id ?? '');
        const row = ids.get(ref) ?? refs.get(ref);
        const label = (proof.label ?? action.label ?? row?.label ?? '').replace(/\s*\*$/, '');
        if (['choose', 'fill', 'date', 'type'].includes(action.op)) {
          record(label, action.value, index, 'action argument', 1);
          if (proof.verified && !proof.error) record(label, proof.onPage ?? action.value, index, 'action proof', 2);
        }
        actions.push({ index, label, value: action.value, op: action.op, verified: proof.verified && !proof.error });
      }
    }
    if (call.name === 'hopper_code' || call.name === 'hopper_execute') {
      scripts.push({ index, code: call.args?.code, result: receipt?.result });
    }

    const view = receipt?.view ?? receipt?.diff ?? (call.name === 'hopper_see' && !receipt ? call.text : '');
    if (!view) continue;
    views.push({ index, view });
    const nodes = view.split('\n').map(parseView).filter(Boolean);
    for (const node of nodes) {
      refs.set(node.ref, node);
      if (node.id) ids.set(node.id, node);
      if (['text', 'textarea', 'dropdown'].includes(node.kind)) record(node.label, node.value, index, 'page view', 3);
    }
    const picked = ordered(nodes.filter(node => node.kind === 'choice' && node.value === 'true').map(node => node.label),
      radioGroups[cold.app] ?? []);
    if (picked.length === 1) checked = { value: picked[0], index, source: 'checked radio' };
    const visibleOrder = ordered(nodes.filter(node => node.label.startsWith('Move ')).map(node =>
      node.label.slice(5).replace('confirmation item', 'Confirm')), checklist);
    if (visibleOrder.length === checklist.length) order = { value: visibleOrder, index, source: 'visible checklist' };
  }
  return { values, actions, views, scripts, order, checked };
}

function rankedDirection(answer, views) {
  const sku = answer.match(/\bSK-\d+\b/)?.[0];
  if (!sku) return undefined;
  for (const { view, index } of views.toReversed()) {
    const rows = [...view.matchAll(/^\+?n\d+ n\d+ (SK-\d+) \| n\d+ .+ \| n\d+ .+ \| n\d+ .+ \| n\d+ (\d+)\s*$/gm)];
    const selected = rows.find(row => row[1] === sku);
    if (!selected || rows.length < 3) continue;
    const quantity = Number(selected[2]);
    const others = rows.filter(row => row !== selected).map(row => Number(row[2]));
    if (others.every(other => other < quantity)) return { value: true, index, source: 'stock row quantities' };
    if (others.every(other => other > quantity)) return { value: false, index, source: 'stock row quantities' };
  }
  const direction = answer.match(/\b(highest|largest|maximum|max|lowest|smallest|minimum|min)\b[^.\n]{0,18}\b(?:quantity|qty)\b/i);
  if (direction) return { value: /^(highest|largest|maximum|max)$/i.test(direction[1]), source: 'archived answer' };
}

export function recoverX3Transcript(task, cold) {
  if (cold.status !== 'proven') throw Error('No independently proven X3 trajectory.');
  const { values, actions, views, scripts, order, checked } = collect(cold);
  const clicks = actions.filter(action => action.op === 'click' && action.verified);
  const answer = typeof cold.answer === 'string' ? cold.answer : JSON.stringify(cold.answer ?? '');
  const evidence = {};
  const collectInput = (key, observation) => {
    if (observation) {
      const { value, index, source } = observation;
      evidence[key] = { index, source };
      return value;
    }
  };
  const field = (key, label) => collectInput(key, values.get(label));
  const selection = (key, label, choices) => {
    const observed = values.get(label);
    if (observed && choices.includes(observed.value)) return collectInput(key, observed);
    const click = clicks.findLast(action => choices.includes(action.label));
    if (click) return collectInput(key, { ...click, value: click.label, source: 'option click' });
    const stated = choices.filter(choice => new RegExp('\\b' + label + '\\s*(?:is |[:*]\\s*)*' + choice + '\\b', 'i').test(answer));
    if (stated.length === 1) return collectInput(key, { value: stated[0], source: 'labeled archived answer' });
    const claims = choices.filter(choice => new RegExp('\\b' + choice + '\\b', 'i').test(answer));
    if (claims.length === 1) return collectInput(key, { value: claims[0], source: 'archived answer' });
  };
  const radio = key => {
    const choice = radioGroups[task.app];
    return collectInput(key, checked) ?? selection(key, key, choice);
  };
  const multiselect = (key, label, choices) => {
    const chips = views.map(({ view }) => ordered([...view.matchAll(/\bguarded button Remove ([^\[\n]+?)\s*(?:\[|$)/gm)]
      .map(match => match[1]), choices));
    const selected = ordered([
      ...chips.flat(),
      ...clicks.map(action => action.label),
      ...actions.filter(action => action.op === 'choose' && action.label === label).map(action => action.value),
    ], choices);
    if (selected.length) return collectInput(key, { value: selected, source: 'option actions and selected chips' });
  };
  const contact = (title, person, email) => ({
    title: field('title', title),
    person: field('person', person),
    email: field('email', email),
  });

  let inputs;
  switch (task.app) {
    case 'clearance':
      inputs = {
        ...contact('Request title', 'Contact name', 'Work email'),
        site: selection('site', 'Site', ['North Annex', 'East Yard', 'West Pier']),
        workType: radio('workType'),
        crew: field('crew', 'Crew size'),
        supervisor: selection('supervisor', 'Supervisor', ['Inez Holt', 'Arun Gale', 'Tessa Finch']),
        shifts: multiselect('shifts', 'Shifts', ['Morning', 'Evening', 'Overnight']),
      };
      break;
    case 'reservation': {
      const dates = values.get('Stay dates');
      const days = observedDays(dates?.value, clicks);
      const mode = radio('package');
      inputs = {
        ...contact('Event name', 'Contact name', 'Contact email'),
        venue: selection('venue', 'Venue', ['Harbor Room', 'Assembly Hall', 'Glass Studio']),
        package: mode,
        guests: field('guests', 'Guests'),
        days: days && collectInput('days', { value: days, index: dates?.index, source: 'date range' }),
        layout: selection('layout', 'Layout', ['Boardroom', 'Theater', 'Classroom']),
        notes: field('notes', 'Accessibility notes'),
        catering: mode === 'Space only' ? null : selection('catering', 'Catering', ['Vegetarian', 'Mixed', 'Tea only']),
      };
      break;
    }
    case 'handover': {
      const mode = radio('mode');
      const markup = scripts.findLast(script => typeof script.result === 'string' && /<(?:strong|b)>[^<]+<\//.test(script.result));
      const summary = values.get('Summary');
      const bold = markup?.result.match(/<(?:strong|b)>([^<]+)<\//)?.[1] ??
        summary?.value.split(/\s+OPS-[A-Z0-9]+/)[0];
      const claimedOrder = answer.split('\n').find(line => /\bchecklist\b/i.test(line) &&
        checklist.every(item => new RegExp('\\b' + item + '\\b').test(line)));
      const reportedOrder = claimedOrder && claimedOrder.match(/\b(?:Inspect|Notify|Confirm|Archive)\b/g);
      const drag = actions.findLast(action => action.op === 'drag' && action.verified);
      const checklistObservation = drag && new Set(reportedOrder).size === checklist.length ?
        { value: [...new Set(reportedOrder)], index: drag.index, source: 'archived answer after drag' } : order;
      inputs = {
        ...contact('Subject', 'Coordinator', 'Reply email'),
        queue: selection('queue', 'Queue', ['Facilities', 'Fulfillment', 'Accounts']),
        mode,
        owner: selection('owner', 'Owner', ['Inez Holt', 'Arun Gale', 'Tessa Finch']),
        urgency: selection('urgency', 'Urgency', ['Priority', 'Critical', 'Routine']),
        watchers: multiselect('watchers', 'Watchers', ['Dispatch', 'Field team', 'Duty manager']),
        accessPoint: mode === 'Remote' ? null : field('accessPoint', 'Access point'),
        bold: bold && collectInput('bold', { value: bold, index: markup?.index ?? summary?.index, source: 'summary read-back' }),
        order: collectInput('order', checklistObservation),
      };
      break;
    }
    case 'desk': {
      const pending = clicks.findIndex(action => action.label === 'Pending requests');
      const person = pending !== -1 ? clicks.slice(pending + 1).find(action =>
        /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(action.label)) : undefined;
      inputs = {
        person: person && collectInput('person', { value: person.label, index: person.index, source: 'pending request click' }),
        disposition: radio('disposition'),
        note: field('note', 'Reviewer note'),
      };
      break;
    }
    case 'inventory':
      inputs = {
        item: field('item', 'Search items'),
        zone: selection('zone', 'Zone', ['North', 'East', 'South', 'West']),
        condition: selection('condition', 'Condition', ['Ready', 'Hold', 'Inspect']),
        descending: collectInput('descending', rankedDirection(answer, views)),
      };
      break;
    default:
      throw Error('Unknown X3 app ' + task.app);
  }
  return { ...x3Program(task.app, inputs), evidence };
}
