const names = ['Avery', 'Bailey', 'Cameron', 'Devin', 'Emery', 'Frankie', 'Harper', 'Indigo', 'Jules', 'Kendall', 'Logan', 'Morgan'];
const colors = ['Amber', 'Cobalt', 'Coral', 'Jade', 'Lavender', 'Ochre', 'Pearl', 'Ruby'];
const teams = ['Distribution', 'Facilities', 'Inventory', 'Operations', 'Planning', 'Research'];
const digits = seed => String(1000 + seed % 9000);

export const fixtureKinds = ['picker', 'wizard', 'table-filter', 'date', 'dependent-dropdown', 'modal', 'virtual-list', 'toast', 'desktop-files'];

export function fixture(kind, seed) {
  if (!fixtureKinds.includes(kind)) throw Error('Unknown teacher fixture: ' + kind);
  let state = seed >>> 0;
  const random = length => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * length);
  };
  const pick = values => values[random(values.length)];
  const shuffle = values => {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
      const other = random(index + 1);
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  };
  const name = pick(names);
  const color = pick(colors);
  const selectedTeam = pick(teams);
  const ticket = color.slice(0, 2).toUpperCase() + '-' + digits(seed);
  const date = offset => `202${7 + random(3)}-${String(1 + random(12)).padStart(2, '0')}-${String(1 + random(24) + offset).padStart(2, '0')}`;
  const firstDate = date(0);
  const secondDate = date(4);
  const dateLabels = pick([['Collection date', 'Return date'], ['Starts on', 'Review on'], ['First visit', 'Second visit']]);
  const groupLabels = pick([['Team', 'Desk'], ['Department', 'Queue'], ['Division', 'Group']]);
  const rows = shuffle(teams).flatMap((team, tier) => shuffle(names).slice(0, 5).map((person, index) =>
    ({ person, team, reference: 'RQ-' + digits(seed + tier * 5 + index) })));
  const selectedRow = pick(rows);
  const otherTeam = teams.find(team => team !== selectedTeam);
  const office = Object.fromEntries(shuffle(teams).map(team => [
    team, shuffle(colors).slice(0, 4).map(shade => shade + ' ' + (groupLabels[1] === 'Desk' ? 'desk' : 'group')),
  ]));
  const selectedOffice = pick(office[selectedTeam]);
  const inventory = shuffle(Array.from({ length: 32 }, (_, index) => pick(colors) + ' binder ' + (index + 1)));
  const firstItem = inventory[8 + random(7)];
  const secondItem = inventory[18 + random(12)];
  const selectedColors = shuffle(colors).slice(0, 3);
  const chosen = pick(selectedColors);
  const zone = pick(['North', 'South', 'East', 'West']);
  const file = color.toLowerCase() + '-' + digits(seed) + '.txt';
  const folder = otherTeam + ' archive';
  const common = { kind, layout: random(3), save: pick(['Save changes', 'Apply selection', 'Confirm details']) };
  const cases = {
    picker: {
      title: 'Supply reservations', people: [name], options: shuffle(colors), rows: shuffle(names).slice(0, 6),
      instruction: `Reserve ${chosen} and ${selectedColors.filter(shade => shade !== chosen).join(' and ')} supplies for ${name}. Save the reservation.`,
      expected: { person: name, items: [...selectedColors].sort() },
    },
    wizard: {
      title: 'Equipment collection', people: shuffle(names), teams: shuffle(teams), zones: shuffle(['North', 'South', 'East', 'West']),
      instruction: `Complete a collection request for ${name} in ${selectedTeam}. Choose the ${zone} collection point and use "${ticket}" as the reference. Confirm the request on the review screen.`,
      expected: { person: name, team: selectedTeam, zone, reference: ticket },
    },
    'table-filter': {
      title: 'Request register', teams: shuffle(teams), rows,
      instruction: `Filter the request register to ${selectedRow.team}. Find the row for ${selectedRow.person} and give its reference code only.`,
      expected: { team: selectedRow.team }, answer: selectedRow.reference,
    },
    date: {
      title: 'Appointment dates', dateLabels: random(2) ? dateLabels : [...dateLabels].reverse(), people: shuffle(names),
      instruction: `Set ${dateLabels[0]} to ${firstDate} and ${dateLabels[1]} to ${secondDate} for ${name}. Save the dates.`,
      expected: { [dateLabels[0]]: firstDate, [dateLabels[1]]: secondDate, person: name },
    },
    'dependent-dropdown': {
      title: 'Work allocation', office, groupLabels, defaultGroup: otherTeam, people: shuffle(names),
      instruction: `Assign ${name} to ${selectedOffice} in ${selectedTeam}. Save the assignment.`,
      expected: { team: selectedTeam, office: selectedOffice, person: name },
    },
    modal: {
      title: 'Request cards', cards: shuffle([...new Set([name, ...shuffle(names).slice(0, 4)])]),
      instruction: `Open the card for ${name}. In its dialog set Status to Reviewed and enter "${ticket}" in the note. Save the card.`,
      expected: { person: name, status: 'Reviewed', note: ticket },
    },
    'virtual-list': {
      title: 'Binder inventory', inventory,
      instruction: `Add "${firstItem}" and "${secondItem}" to the inventory selection. Save the selection.`,
      expected: { items: [firstItem, secondItem].sort() },
    },
    toast: {
      title: 'Import status', teams: shuffle(teams), people: shuffle(names), ticket,
      instruction: `Preview the import for ${name} in ${selectedTeam}. Read the confirmation code in the notification and give the code only.`,
      expected: { person: name, team: selectedTeam }, answer: ticket,
    },
    'desktop-files': {
      title: 'Local file manager', files: shuffle([file, color.toLowerCase() + '-draft.txt', 'readme.txt', 'notes.txt']),
      folders: shuffle([folder, selectedTeam + ' archive', 'Inbox', 'Staging']),
      instruction: `In the file manager, rename ${file} to ${name.toLowerCase()}.txt, then move the renamed file to ${folder}. Open ${folder} to verify the file is there.`,
      expected: { original: file, file: name.toLowerCase() + '.txt', folder, open: folder },
    },
  };
  return { ...common, ...cases[kind] };
}

function render(config) {
  const element = (name, attrs = {}, ...children) => {
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  };
  const root = document.querySelector('main');
  const section = element('section', { 'aria-label': config.title });
  const feedback = element('p', { role: 'status' });
  root.className = 'layout-' + config.layout;
  root.append(element('h1', {}, config.title), section, feedback);
  document.title = config.title;
  let saved, savedAt;
  const record = (values, message = 'Changes saved') => {
    saved = values;
    savedAt = Date.now();
    feedback.textContent = message;
  };
  Object.defineProperty(window, 'hopperFixtureReadBack', { value: () => ({ saved, savedAt }) });

  const label = (text, control) => element('label', {}, text, control);
  const button = (text, onclick) => element('button', { type: 'button', onclick }, text);
  const field = (text, type = 'text') => {
    const control = element('input', { type });
    return [label(text, control), control];
  };
  const select = (text, options, onchange = () => {}) => {
    const control = element('select', { onchange }, ...options.map(option => element('option', { value: option }, option)));
    return [label(text, control), control];
  };
  const chooseFrom = values => ['Choose one', ...values];
  const show = (...content) => section.replaceChildren(...content);
  const save = onclick => button(config.save, onclick);
  const { kind } = config;

  if (kind === 'picker') {
    const [personLabel, person] = select('Reserved for', chooseFrom([...new Set([...config.rows, ...config.people])]));
    const choices = config.options.map(shade => [shade, element('input', { type: 'checkbox' })]);
    const list = element('fieldset', {}, element('legend', {}, 'Supply colors'), ...choices.map(([shade, control]) => label(shade, control)));
    show(...(config.layout === 1 ? [list, personLabel] : [personLabel, list]), save(() =>
      record({ person: person.value, items: choices.filter(([, control]) => control.checked).map(([shade]) => shade).sort() })));
  }

  if (kind === 'wizard') {
    const [personLabel, person] = select('Requester', chooseFrom(config.people));
    const [teamLabel, team] = select('Request team', chooseFrom(config.teams));
    const [zoneLabel, zone] = select('Collection point', chooseFrom(config.zones));
    const [refLabel, reference] = field('Reference');
    const details = () => show(element('h2', {}, 'Collection details'), zoneLabel, refLabel, button('Back', requester), button('Review request', review));
    const requester = () => show(element('h2', {}, 'Requester details'), personLabel, teamLabel, button('Continue', details));
    const review = () => show(element('h2', {}, 'Review request'),
      element('p', {}, [person.value, team.value, zone.value, reference.value].join(' · ')),
      button('Back', details), button('Confirm request', () => record({ person: person.value, team: team.value, zone: zone.value, reference: reference.value })));
    requester();
  }

  if (kind === 'table-filter') {
    const body = element('tbody');
    const [teamLabel, team] = select('Filter by team', ['All teams', ...config.teams], () => {
      drawRows();
      record({ team: team.value }, 'Showing ' + team.value);
    });
    const headings = config.layout === 1 ? ['Team', 'Reference', 'Requester'] : ['Requester', 'Team', 'Reference'];
    const drawRows = () => body.replaceChildren(...config.rows
      .filter(row => team.value === 'All teams' || row.team === team.value)
      .map(row => element('tr', {}, ...(config.layout === 1 ? [row.team, row.reference, row.person] : [row.person, row.team, row.reference])
        .map(value => element('td', {}, value)))));
    drawRows();
    show(teamLabel, element('table', {}, element('thead', {}, element('tr', {}, ...headings.map(text => element('th', { scope: 'col' }, text)))), body));
  }

  if (kind === 'date') {
    const [personLabel, person] = select('Attendee', chooseFrom(config.people));
    const dates = config.dateLabels.map(text => field(text, 'date'));
    show(...dates.map(([name]) => name), personLabel, save(() => record({
      ...Object.fromEntries(config.dateLabels.map((text, index) => [text, dates[index][1].value])), person: person.value,
    })));
  }

  if (kind === 'dependent-dropdown') {
    const [officeLabel, office] = select(config.groupLabels[1], []);
    const [teamLabel, team] = select(config.groupLabels[0], Object.keys(config.office), () => fillOptions());
    const [personLabel, person] = select('Assign to', chooseFrom(config.people));
    const fillOptions = () => office.replaceChildren(...chooseFrom(config.office[team.value])
      .map(option => element('option', { value: option }, option)));
    team.value = config.defaultGroup;
    fillOptions();
    show(teamLabel, officeLabel, personLabel, save(() => record({ team: team.value, office: office.value, person: person.value })));
  }

  if (kind === 'modal') {
    const dialog = element('dialog', { 'aria-label': 'Edit request' });
    show(...config.cards.map(person => button('Open ' + person, () => {
      const [statusLabel, status] = select('Status', ['New', 'In progress', 'Reviewed', 'Archived']);
      const [noteLabel, note] = field('Note');
      dialog.replaceChildren(element('h2', {}, 'Edit ' + person), statusLabel, noteLabel,
        button('Cancel', () => dialog.close()), save(() => {
          record({ person, status: status.value, note: note.value });
          dialog.close();
        }));
      dialog.showModal();
    })), dialog);
  }

  if (kind === 'virtual-list') {
    const selected = new Set();
    const size = 8;
    const rowHeight = 44;
    const viewport = element('div', { tabindex: '0', role: 'region', 'aria-label': 'Scrollable binder list', class: 'viewport' });
    const spacer = element('div', { class: 'spacer' });
    const group = element('div', { class: 'virtual-rows' });
    spacer.style.height = config.inventory.length * rowHeight + 'px';
    spacer.append(group);
    viewport.append(spacer);
    let first = -1;
    function draw() {
      const start = Math.floor(viewport.scrollTop / rowHeight);
      if (start === first) return;
      first = start;
      group.style.top = first * rowHeight + 'px';
      group.replaceChildren(...config.inventory.slice(first, first + size).map(item => {
        const checkbox = element('input', { type: 'checkbox', onchange: () => {
          if (checkbox.checked) selected.add(item);
          else selected.delete(item);
          feedback.textContent = [...selected].join(', ');
        } });
        checkbox.checked = selected.has(item);
        return label(item, checkbox);
      }));
    }
    viewport.addEventListener('scroll', draw);
    show(viewport, button('Previous binders', () => { viewport.scrollTop -= size * rowHeight; draw(); }),
      button('Next binders', () => { viewport.scrollTop += size * rowHeight; draw(); }),
      save(() => record({ items: [...selected].sort() })));
    draw();
  }

  if (kind === 'toast') {
    const [personLabel, person] = select('Import owner', chooseFrom(config.people));
    const [teamLabel, team] = select('Import team', chooseFrom(config.teams));
    let timer;
    show(personLabel, teamLabel, button('Preview import', () => {
      record({ person: person.value, team: team.value }, 'Confirmation code ' + config.ticket);
      clearTimeout(timer);
      timer = setTimeout(() => { feedback.textContent = 'Preview complete'; }, 12000);
    }));
  }

  if (kind === 'desktop-files') {
    const dialog = element('dialog');
    const files = new Map(config.files.map(file => [file, { original: file, folder: 'Inbox' }]));
    let openFolder = 'Inbox', selected;
    const [renameLabel, rename] = field('New file name');
    const [destinationLabel, destination] = select('Destination folder', chooseFrom(config.folders));
    const list = element('section', { 'aria-label': 'Files in folder' });
    const folderHeading = element('h2');
    const draw = () => {
      folderHeading.textContent = openFolder;
      list.replaceChildren(...[...files].filter(([, entry]) => entry.folder === openFolder).map(([file]) =>
        button(file, event => {
          selected = file;
          for (const item of list.children) item.setAttribute('aria-pressed', String(item === event.currentTarget));
          feedback.textContent = 'Selected ' + file;
        })));
    };
    const navigation = element('nav', { 'aria-label': 'Folders' }, ...config.folders.map(folder => button('Open ' + folder, () => {
      openFolder = folder;
      selected = undefined;
      draw();
      const match = [...files].find(([file, entry]) => file !== entry.original && entry.folder === folder);
      if (match) record({ original: match[1].original, file: match[0], folder: match[1].folder, open: folder }, match[0] + ' is in ' + folder);
    })));
    const renameButton = button('Rename selected file', () => {
      if (!selected) return;
      rename.value = selected;
      dialog.replaceChildren(element('h2', {}, 'Rename file'), renameLabel, button('Save file name', () => {
        if (!rename.value || files.has(rename.value)) return;
        files.set(rename.value, files.get(selected));
        files.delete(selected);
        selected = undefined;
        dialog.close();
        draw();
      }));
      dialog.showModal();
    });
    const moveButton = button('Move selected file', () => {
      if (!selected) return;
      destination.selectedIndex = 0;
      dialog.replaceChildren(element('h2', {}, 'Move file'), destinationLabel, button('Move file', () => {
        if (!config.folders.includes(destination.value)) return;
        files.get(selected).folder = destination.value;
        selected = undefined;
        dialog.close();
        draw();
      }));
      dialog.showModal();
    });
    show(navigation, folderHeading, list, renameButton, moveButton, dialog);
    draw();
  }
}

export function fixtureHtml({ expected, answer, instruction, ...page }) {
  const publicConfig = JSON.stringify(page).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <style>
    body { color: #202b35; font: 16px system-ui; margin: 18px; background: #f7f9fb; }
    main { max-width: 760px; margin: auto; } h1 { margin: 0 0 12px; font-size: 25px; }
    h2 { font-size: 17px; } section, nav { padding: 10px; } main > section { background: white; border: 1px solid #ccd6df; }
    label { display: flex; align-items: center; gap: 9px; margin: 9px 0; }
    select, input, button { font: inherit; padding: 5px 9px; } button { margin: 4px; cursor: pointer; }
    fieldset { display: flex; flex-wrap: wrap; gap: 0 15px; }
    table { border-collapse: collapse; } th, td { text-align: left; }
    th, td { padding: 4px 12px; border-bottom: 1px solid #ccd6df; }
    [role=status] { min-height: 1.5em; font-weight: 600; }
    .layout-1 label { justify-content: space-between; max-width: 440px; }
    .layout-2 main > section, .layout-2 > section { border-radius: 8px; padding: 17px; }
    .viewport { height: 352px; width: min(100%, 500px); overflow-y: scroll; border: 1px solid #6a7784; }
    .spacer { position: relative; } .virtual-rows { position: absolute; width: 100%; }
    .virtual-rows label { height: 44px; padding: 0 6px; margin: 0; }
    dialog { min-width: 300px; padding: 20px; } dialog::backdrop { background: #202b3580; }
  </style>
  <main></main><script>(${render.toString()})(${publicConfig})</script></html>`;
}

export function gradeFixture(config, metadata, answer) {
  const mismatchedFields = Object.keys(config.expected).filter(key =>
    JSON.stringify(metadata.saved?.[key]) !== JSON.stringify(config.expected[key]));
  const answerMatches = config.answer === undefined || answer?.trim() === config.answer;
  const fieldsMatch = mismatchedFields.length === 0;
  const reason = !metadata.saved ? 'no saved state' : !fieldsMatch ? 'saved fields differ' : !answerMatches ? 'answer differs' : null;
  return { score: Number(fieldsMatch && answerMatches),
    evaluation: { ...metadata, fieldsMatch, mismatchedFields, answerMatches, reason } };
}
