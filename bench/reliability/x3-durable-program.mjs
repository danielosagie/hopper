// Port the completed X3 tool traces to executable programs. The task text
// supplies constants. The program reads record data through the visible UI.
const quoted = text => [...text.matchAll(/"([^"]+)"/g)].map(match => match[1]);
const alternatives = (text, values) => values.filter(value => new RegExp('\\b' + value + '\\b', 'i').test(text));
const first = (text, values) => alternatives(text, values)[0];
const names = ['Inez Holt', 'Arun Gale', 'Tessa Finch'];
const months = 'January February March April May June July August September October November December'.split(' ');

function taskInputs(task) {
  const text = task.instruction;
  const quotes = quoted(text);
  const contact = text.match(/([A-Z][a-z]+ [A-Z][a-z]+) \(([^)]+@[^)]+)\)/);
  const base = { title: quotes[0], person: contact?.[1], email: contact?.[2] };
  if (task.app === 'clearance') {
    return { ...base,
      site: first(text, ['North Annex', 'East Yard', 'West Pier']),
      workType: first(text, ['Standard', 'Restricted']),
      crew: text.match(/crew(?: size)? (?:of |to |is )?(\d+)/i)?.[1],
      supervisor: first(text, names), shifts: alternatives(text, ['Morning', 'Evening', 'Overnight']) };
  }
  if (task.app === 'reservation') {
    const dates = text.match(new RegExp('(' + months.join('|') + ') (\\d+) (?:to|through) \\1 (\\d+), (\\d{4})'));
    const days = dates && dates.slice(2, 4).map(day => {
      const date = new Date(Date.UTC(Number(dates[4]), months.indexOf(dates[1]), Number(day)));
      const suffix = ['th', 'st', 'nd', 'rd'][Number(day) % 10] ?? 'th';
      const weekDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(date);
      return 'Choose ' + weekDay + ', ' + dates[1] + ' ' + day + (+day > 10 && +day < 14 ? 'th' : suffix) + ', ' + dates[4];
    });
    return { ...base, venue: first(text, ['Harbor Room', 'Assembly Hall', 'Glass Studio']),
      package: first(text, ['Hosted', 'Space only']), guests: text.match(/(\d+) guests/)?.[1], days,
      layout: first(text, ['Boardroom', 'Theater', 'Classroom']), notes: quotes[1],
      catering: first(text, ['Vegetarian', 'Mixed', 'Tea only']) ?? null };
  }
  if (task.app === 'handover') {
    const order = text.match(/checklist to ([A-Z][a-z]+), ([A-Z][a-z]+), ([A-Z][a-z]+), ([A-Z][a-z]+)/i)?.slice(1);
    return { ...base, queue: first(text, ['Facilities', 'Fulfillment', 'Accounts']),
      mode: first(text.split('summary')[0].split('Summary')[0], ['Remote', 'On site']), owner: first(text, names),
      urgency: first(text, ['Priority', 'Critical', 'Routine']),
      watchers: alternatives(text, ['Dispatch', 'Field team', 'Duty manager']).filter(value =>
        value !== 'Dispatch' || /watchers[^.]*\bDispatch\b/.test(text)),
      accessPoint: quotes.length > 2 ? quotes[1] : null, bold: quotes.at(-1), order };
  }
  if (task.app === 'desk') {
    return { person: text.match(/([A-Z][a-z]+ [A-Z][a-z]+)'s pending request/)?.[1],
      disposition: first(text, ['Hold', 'Escalate']), note: quotes[0] };
  }
  if (task.app === 'inventory') {
    return { item: text.match(/\b(Cable|Lamp|Motor|Panel|Gasket|Fixture) items\b/)?.[1],
      zone: first(text, ['North', 'South', 'East', 'West']),
      condition: first(text, ['Ready', 'Hold', 'Inspect']),
      descending: /\b(?:highest|largest)\b/.test(text) };
  }
  throw Error('Unknown X3 app ' + task.app);
}

const common = `
const button = name => page.getByRole('button', {name, exact:true});
const label = name => page.getByLabel(name, {exact:true});
const pick = (name, value) => choose(name, value);
const radio = name => page.getByRole('radio', {name, exact:true}).check();
const multi = async (name, values) => {
  await page.act({op:'click',label:name});
  for (const value of values) await page.getByRole('option',{name:value,exact:true}).click();
  await page.keyboard.press('Escape');
};
const fillInput = (name, key) => label(name).fill(input(key));
const disclosureValues = async () => {
  const values = (await page.locator('.disclosure-content dl').innerText()).trim().split(/\\n+/);
  return Object.fromEntries(Array.from({length: values.length / 2}, (_, i) => [values[2*i].trim(), values[2*i+1].trim()]));
};
const review = async () => {
  await button('Open Review').click();
  await expect(await page.getByText('The draft is ready to review. Publishing is a separate action.', {exact:true}).isVisible(), true);
};
`;

const programs = {
  clearance: `
await fillInput('Request title', 'title');
await fillInput('Contact name', 'person');
await fillInput('Work email', 'email');
await pick('Site', input('site'));
await radio(input('workType'));
await button('Open Access').click();
await fillInput('Crew size', 'crew');
await pick('Supervisor', input('supervisor'));
await multi('Shifts',input('shifts'));
await label('Safety briefing').check();
await button('Site roster').click();
const roster = await disclosureValues();
await label('Badge note').fill(roster['Badge note']);
if (input('workType') === 'Restricted') {
  await label('Escort').check();
  await label('Permit code').fill(roster['Permit code']);
}
await review();
`,
  reservation: `
await fillInput('Event name','title');
await fillInput('Contact name','person');
await fillInput('Contact email','email');
await pick('Venue',input('venue'));
await radio(input('package'));
await fillInput('Guests','guests');
await button('Open Schedule').click();
await label('Stay dates').click();
for (const day of input('days')) await page.getByLabel(day,{exact:true}).click();
await pick('Layout',input('layout'));
await fillInput('Accessibility notes','notes');
if (input('catering')) await pick('Catering', input('catering'));
await button('Current event brief').click();
const phrase = await page.locator('.disclosure-content strong').innerText();
await label('Schedule reference').fill(phrase);
await review();
`,
  handover: `
await fillInput('Subject','title');
await fillInput('Coordinator','person');
await fillInput('Reply email','email');
await pick('Queue',input('queue'));
await radio(input('mode'));
await button('Open Plan').click();
await pick('Owner',input('owner'));
await pick('Urgency',input('urgency'));
await multi('Watchers',input('watchers'));
if (input('accessPoint')) await fillInput('Access point','accessPoint');
await button('Shift bulletin').click();
const callSign = await page.locator('.disclosure-content strong').innerText();
await page.getByRole('textbox',{name:'Summary',exact:true}).fillRichText(input('bold'), ' ' + callSign);
const order = input('order');
const handle = item => button('Move ' + (item === 'Confirm' ? 'confirmation item' : item));
const current = ['Inspect', 'Notify', 'Confirm', 'Archive'];
for (const [i, item] of order.entries()) {
  const j = current.indexOf(item);
  if (i === j) continue;
  await handle(item).dragTo(handle(current[i]), {placement:'before'});
  current.splice(i, 0, ...current.splice(j, 1));
}
await review();
`,
  desk: `
const editor = page.frameLocator('iframe');
const fillEditor = async (name, value) => {
  const field = editor.getByLabel(name,{exact:true});
  await field.click();
  await page.keyboard.type(value);
  await expect(await field.inputValue(),value);
};
const action = name => editor.getByRole('button', {name, exact:true});
await editor.getByRole('tab', {name:'Pending requests',exact:true}).click();
await action(input('person')).click();
await action('Current routing slip').click();
const routing = (await editor.locator('.disclosure-content dl').innerText()).trim().split(/\\n+/).map(x => x.trim());
const values = Object.fromEntries(Array.from({length: routing.length / 2}, (_, i) => [routing[2*i], routing[2*i+1]]));
await pick('Target team',values['Target team']);
await pick('Access level',values['Access level']);
await fillEditor('Routing code', values['Routing code']);
await editor.getByRole('radio',{name:input('disposition'),exact:true}).check();
await fillEditor('Reviewer note', input('note'));
await action('Preview handoff').click();
const receipt = await editor.locator('section[aria-label="Handoff preview"] strong').innerText();
await expect(/^PV-[A-Z0-9]+$/.test(receipt), true, 'Preview receipt visible');
return {receipt};
`,
  inventory: `
await pick('Zone', input('zone'));
await pick('Condition', input('condition'));
await fillInput('Search items', 'item');
const direction = input('descending') ? 'descending' : 'ascending';
const heading = page.locator('thead th[aria-sort]');
await button('Quantity').click();
if (await heading.getAttribute('aria-sort') !== direction) await button('Quantity').click();
await expect(await heading.getAttribute('aria-sort'), direction, 'Inventory sorted by quantity');
const [table] = await find({role:'table'});
const {rows} = await read(table);
const sku = rows.find(row => /^SK-\\d+$/.test(row.cells[0].text))?.cells[0].text;
await expect(/^SK-\\d+$/.test(sku), true, 'Ranked stock item visible');
await button(sku).click();
const count = Number((await page.getByRole('status').innerText()).match(/\\d+/)[0]);
const detail = (await page.locator('section[aria-label="Stock detail"] dl').innerText()).trim().split(/\\n+/);
await expect(detail[1].trim(), sku, 'Correct stock detail open');
return {count, sku, quantity:Number(detail[3]), bin:detail[5].trim()};
`,
};

export function portX3(task, cold) {
  const actions = cold.trace.filter(call => ['hopper_act', 'hopper_execute', 'hopper_code'].includes(call.name));
  if (cold.status !== 'proven' || !actions.length) throw Error('No independently proven X3 trajectory.');
  return { ...x3Program(task.app, taskInputs(task)), archivedActions: actions.length };
}

export function x3Program(app, inputs) {
  const unknown = Object.keys(inputs).filter(name => inputs[name] === undefined);
  if (unknown.length) throw Error('Program input could not be recovered: ' + unknown.join(', '));
  return { code: common + programs[app], inputs };
}
