const screen = document.querySelector('#screen');
const auth = document.querySelector('#auth');
const tokenInput = document.querySelector('#token');
const lock = document.querySelector('#lock');
const message = document.querySelector('#message');
const tokenKey = 'hopper-dashboard-token';
const legacyToken = sessionStorage.getItem('fc-dashboard-token');
if (legacyToken !== null) {
  if (sessionStorage.getItem(tokenKey) === null) sessionStorage.setItem(tokenKey, legacyToken);
  sessionStorage.removeItem('fc-dashboard-token');
}
const statusNames = {
  passed: 'Passed', partial: 'Partial proof', needs: 'Unanswered fields', gated: 'Gated',
  fast: 'Fast', verified: 'Verified', corrected: 'Corrected', repaired: 'Repaired', broken: 'Broken',
  error: 'Error', running: 'Running', open: 'Open', closed: 'Closed', interrupted: 'Interrupted',
  ready: 'Ready', starting: 'Starting', reloading: 'Reloading', unavailable: 'Unavailable',
  completed: 'Completed', failed: 'Failed', limited: 'Stopped at limit', approval: 'Review approval',
  external: 'External', disabled: 'Disabled', matched: 'Yes',
  submitted: 'Submitted', finish_manually: 'Finish manually', checking: 'Checking the proposal',
};
const kindNames = { fill: 'Dry fill', navigate: 'Navigation', session: 'Session', do: 'Goal', extract: 'Extraction', agent: 'Agent' };
const images = new Set();
let generation = 0;
let healthTimer;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
const link = (text, href) => Object.assign(element('a', text), { href });
const code = text => element('code', text);
const empty = text => element('p', text, 'muted');
const valueText = value => value == null ? '–' : typeof value === 'string' ? value : JSON.stringify(value);
const valueAt = (data, pointer) => pointer ? pointer.slice(1).split('/').reduce((value, part) => {
  const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
  return Object.hasOwn(value ?? {}, key) ? value[key] : undefined;
}, data) : data;
const ms = value => value == null ? '–' : Math.round(value).toLocaleString() + ' ms';
const percent = value => value == null ? '–' : Math.round(value * 100) + '%';
const countLabel = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
const hostHash = host => '#sites/' + encodeURIComponent(host);
const runLink = run => Object.assign(link(run.id.slice(0, 8), '#runs/' + encodeURIComponent(run.id)), { className: 'run-link' });
const status = name => {
  const node = element('span', statusNames[name] ?? name, 'status');
  if (['passed', 'verified', 'repaired', 'ready', 'matched', 'submitted'].includes(name)) node.classList.add('status-pass');
  if (['needs', 'gated', 'partial', 'error', 'interrupted', 'broken', 'unavailable', 'finish_manually'].includes(name)) node.classList.add('status-warn');
  return node;
};
const errorText = value => typeof value === 'string' ? value.replace(/^(?:\s*(?:[\w]+Error|Error):\s*)+/i, '') : value;

async function api(path, asBlob = false, { method = 'GET', credential = sessionStorage.getItem(tokenKey) ?? '', body } = {}) {
  const headers = { Authorization: 'Bearer ' + credential };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  if (response.status === 204) return;
  if (asBlob && response.ok) return response.blob();
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(errorText(data.error.message)), { code: data.error.code, status: response.status });
  return data;
}

function table(headers, rows) {
  const result = element('table');
  const head = result.createTHead().insertRow();
  for (const name of headers) {
    const column = element('th', name);
    column.scope = 'col';
    head.append(column);
  }
  const body = result.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    for (const value of cells) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = valueText(value);
    }
  }
  const wrap = element('div', undefined, 'table-wrap');
  wrap.append(result);
  return wrap;
}

function section(title, children, fallback) {
  const result = element('section');
  result.append(element('h2', title), ...(children.length ? children : [empty(fallback)]));
  return result;
}

function details(title, content) {
  const wrapper = element('details');
  const heading = element('summary');
  heading.append(title);
  const body = element('div', undefined, 'detail');
  body.append(...content);
  wrapper.append(heading, body);
  return wrapper;
}

function failureText(failure) {
  return failure ? [failure.field, failure.kind, errorText(failure.reason)].filter(Boolean).join(' · ') : '–';
}

function runsTable(runs) {
  return table(['Run', 'Type', 'Status', 'Time', 'Started'], runs.map(run =>
    [runLink(run), kindNames[run.kind] ?? run.kind, status(run.status),
      ms(run.totalMs), new Date(run.startedAt).toLocaleString()]));
}

function healthRow({ model }) {
  return table(['Service', 'Status', 'Startup', 'Restarts', 'Last error'], [
    [model.model ?? 'Local model', status(model.status), ms(model.startup?.ms), model.restarts, errorText(model.error)],
  ]);
}

function sitesPage({ sites }, health, request) {
  screen.append(element('h1', 'Sites'));
  screen.append(sites.length ? table(['Host', 'Forms', 'Runs', 'Pass rate (last 50)', 'Median', 'P90', 'Last failure'],
    sites.map(site => [
      link(site.host, hostHash(site.host)), site.forms.length, site.runCount, percent(site.passRate),
      ms(site.medianMs), ms(site.p90Ms), failureText(site.lastFailure),
    ])) : empty('No runs yet.'));
  const panel = section('Health', [healthRow(health)]);
  screen.append(panel);
  async function refreshHealth() {
    try {
      const result = await api('/v1/health');
      if (request === generation) panel.lastElementChild.replaceWith(healthRow(result));
    } catch {}
    if (request === generation) healthTimer = setTimeout(refreshHealth, 2000);
  }
  healthTimer = setTimeout(refreshHealth, 2000);
}

function goalRunsPage(goals, extractions, agents) {
  screen.append(element('h1', 'Runs'));
  screen.append(section('Agent runs', agents.runs.length ? [table(['Run', 'Model', 'Task', 'Status', 'Time', 'Started'],
    agents.runs.map(run => [runLink(run), run.model, run.goal, status(run.status), ms(run.totalMs), timestamp(run.startedAt)]))] :
    [], 'No agent runs recorded.'));
  for (const [title, rows, goal] of [['Goals', goals.runs, true], ['Extractions', extractions.runs, false]]) {
    screen.append(section(title, rows.length ? [table(['Run', 'Site', ...(goal ? ['Goal'] : []), 'Status', 'Model calls', 'Time', 'Started'],
      rows.map(run => [runLink(run), Object.assign(link(run.host, hostHash(run.host)), { className: 'host-link' }),
        ...(goal ? [run.goal] : []), status(run.status),
        run.modelCalls, element('span', ms(run.totalMs), 'numeric'), timestamp(run.startedAt)]))] : [], 'No runs recorded.'));
  }
}

function plansTable(plans) {
  const list = element('div');
  for (const plan of plans) {
    const label = element('span', undefined, 'step-head');
    label.append(code(plan.hash), element('span', plan.sections.map(part => part.name + ' (' + part.bindings.length + ')').join(', ')));
    list.append(details(label, [table(['Section', 'Hash', 'Bindings'], plan.sections.map(part =>
      [part.name, code(part.hash), part.bindings]))]));
  }
  return list;
}
const recipesTable = recipes => table(['Widget', 'Opener', 'Options', 'Search'], recipes.map(recipe =>
  [recipe.family, recipe.opener, recipe.options, recipe.search ? 'Yes' : '–']));

const shortRun = id => runLink({ id });
const timestamp = date => new Date(date).toLocaleString();
const versionNames = { compiled: 'First compile', repaired: 'Section repaired', verification: 'Binding corrected', observed: 'Plan updated' };

function planHealth(scope, showFingerprint = false) {
  const versions = scope.planVersions ?? [];
  const repairs = scope.repairs ?? [];
  const bindings = scope.bindings ?? [];
  const oldest = scope.oldestUnverified;
  const breakdown = table(['Binding state', 'Count'], Object.entries(scope.states ?? {}).map(([state, count]) =>
    [status(state), count]));
  const versionTable = versions.length ? table(
    ['Version', ...(showFingerprint ? ['Form'] : []), 'Change', 'Run', 'Recorded'],
    versions.map(version => [
      version.version, ...(showFingerprint ? [code(version.fingerprint)] : []),
      [versionNames[version.kind], ...version.repairs.flatMap(repair => repair.changes.map(change => change.field + ' · ' + change.reason)),
        ...((version.changes ?? []).filter(change => change.state === 'corrected').map(change => change.question))].join(' · '),
      shortRun(version.runId), timestamp(version.at),
    ])) : empty('No plan versions recorded.');
  const repairTable = repairs.length ? table(
    ['Section', 'Status', 'Failed step', 'Outcome', 'Time', 'Model calls', 'Run'],
    repairs.map(repair => [repair.section, status(repair.status),
      [repair.failed?.field, repair.failed?.reason].filter(Boolean).join(' · '),
      errorText(repair.error) ?? (countLabel(repair.proof?.filter(field => field.match).length ?? 0, 'field') + ' proved'),
      ms(repair.timing.ms), repair.modelCalls, shortRun(repair.runId)])) : empty('No repairs recorded.');
  const bindingTable = bindings.length ? details('Binding details', [table(
    ['Section', 'Question', 'State', 'Fast binding', 'Opus binding', 'Reason'],
    bindings.map(field => [field.section, field.question, status(field.state), field.verification?.fast,
      field.verification?.opus, field.verification?.reason]))]) : null;
  return [
    element('h3', 'Plan versions'), versionTable,
    element('h3', 'Repairs'), repairTable,
    element('h3', 'Binding states'), breakdown,
    element('h3', 'Oldest unverified binding'), oldest
      ? table(['Section', 'Question', 'Since'], [[oldest.section, oldest.question, timestamp(oldest.since)]])
      : empty('No unverified bindings.'),
    ...(bindingTable ? [bindingTable] : []),
  ];
}

function sitePage(site) {
  const crumb = element('p', undefined, 'crumb');
  crumb.append(link('Sites', '#sites'));
  screen.append(crumb, element('h1', site.host));
  const forms = site.forms.map(form => {
    const label = element('span', undefined, 'step-head');
    label.append(code(form.fingerprint), element('span', countLabel(form.runCount, 'fill')),
      element('span', percent(form.passRate) + ' pass'), element('span', ms(form.medianMs) + ' median'),
      element('span', ms(form.p90Ms) + ' p90'));
    const sections = form.sections.map(part => details(
      part.name + ' · ' + countLabel(part.fields.length, 'field'),
      [table(['ID', 'Question', 'Kind', 'Required'], part.fields.map(field =>
        [field.id, field.question, field.kind, field.required ? 'Yes' : '–']))]));
    return details(label, [
      ...(form.lastFailure ? [element('p', 'Last failure · ' + failureText(form.lastFailure))] : []),
      ...planHealth(form),
      element('h3', 'Sections'), ...(sections.length ? sections : [empty('No sections recorded.')]),
      element('h3', 'Cached plans'), form.plans.length ? plansTable(form.plans) : empty('No cached plans.'),
      element('h3', 'Widget recipes'), form.recipes.length ? recipesTable(form.recipes) : empty('No widget recipes.'),
      element('h3', 'Recent runs'), runsTable(form.runs),
    ]);
  });
  if (forms.length) forms[0].open = true;
  screen.append(section('Host health', [table(['Pass rate (last 50)', 'Runs', 'Median', 'P90'],
    [[percent(site.passRate), site.runCount, ms(site.medianMs), ms(site.p90Ms)]]), ...planHealth(site, true)]),
    section('Form fingerprints', forms, 'No forms compiled.'),
    section('Site plans', site.plans.length ? [plansTable(site.plans)] : [], 'No cached plans.'),
    section('Site recipes', site.recipes.length ? [recipesTable(site.recipes)] : [], 'No widget recipes.'),
    section('Recent runs', site.runs.length ? [runsTable(site.runs)] : [], 'No runs yet.'));
}

function siteMapPage({ edges, runs }) {
  screen.append(element('h1', 'Site map'));
  const groups = Map.groupBy(edges, edge => edge.family);
  const families = [...groups].map(([family, transitions]) => {
    const content = table(['From', 'Action', 'Selection', 'To', 'Observations'], transitions.map(edge => [
      edge.from.name + ' ' + edge.from.path, edge.locator.op,
      edge.locator.application ? 'Application form' : edge.locator.label ?? edge.locator.name ??
        ({ title: 'First title match', first: 'First result', 'exact title': 'Requested title' })[edge.locator.choice] ?? edge.locator.choice,
      edge.to.name + ' ' + edge.to.path, edge.observations,
    ]));
    const group = details(family + ' · ' + countLabel(transitions.length, 'edge'), [content]);
    group.open = true;
    return group;
  });
  screen.append(...(families.length ? families : [empty('No navigation paths recorded.')]),
    section('Navigation runs', runs.length ? [table(['Run', 'Goal', 'Status', 'Map steps', 'Model calls', 'Time'], runs.map(run => [
      runLink(run), run.goal, status(run.status), run.map && run.map.matched + ' / ' + run.map.steps, run.modelCalls, ms(run.totalMs),
    ]))] : [], 'No navigation runs yet.'));
}

function navigationRun(run) {
  screen.append(element('p', run.goal), section('Path', run.path.length ? [table(
    ['From', 'Action', 'Source', 'To'], run.path.map(step => [
      step.fromUrl, step.action.label, step.source, step.toUrl,
    ]))] : [], 'No steps taken.'));
  screen.append(section('Final page', run.view ? [element('pre', run.view.text)] : [], 'No page compiled.'));
  screen.append(section('Visited pages', run.pages.length ? [table(
    ['URL', 'View tokens', 'Load time', 'Compile time', 'Start load', 'End load'], run.pages.map(page => [
      page.url, page.tokens?.view, ms(page.load?.ms), ms(page.compile?.ms), page.load?.start.loadavg, page.load?.end.loadavg,
    ]))] : [], 'No pages visited.'));
  screen.append(section('Timings and load', [timingTable(run.timings)]));
  if (run.failure) screen.append(section('Failure', [element('p', failureText(run.failure))]));
}

const phaseLabel = { open: 'Open and compile', view: 'View', bind: 'Bind', act: 'Act', prove: 'Prove', repair: 'Repair',
  navigate: 'Navigate', continue: 'Continue', stop: 'Stop before submit', extract: 'Extract', approval: 'Approval', commit: 'Commit' };
function timingTable(timings) {
  const samples = Object.entries(timings).filter(([, timing]) => timing?.start);
  return table(['Timing', 'Elapsed', 'Start load', 'End load', 'Start / end I/O pressure'],
    samples.map(([name, timing]) => [name, ms(timing.ms), timing.start.loadavg, timing.end.loadavg,
      [timing.start, timing.end].map(point => {
        const some = point.ioAvg10?.some ?? point.ioAvg10;
        return typeof some === 'number' ? some + '%' : 'unavailable';
      }).join(' / ')]));
}

function screenshotStep(step) {
  if (!step.screenshot) return empty(errorText(step.screenshotError) ?? 'No screenshot captured.');
  const button = element('button', 'Show screenshot');
  button.type = 'button';
  const box = element('div');
  box.append(button);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const blob = await api(step.screenshot.url, true);
      if (!box.isConnected) return;
      const url = URL.createObjectURL(blob);
      images.add(url);
      box.replaceChildren(Object.assign(element('img', undefined, 'capture'), {
        src: url, alt: 'Browser viewport after step ' + step.sequence,
      }));
    } catch (error) {
      button.disabled = false;
      showMessage(error.message);
    }
  });
  return box;
}

function timelineStep(step) {
  const label = element('span', undefined, 'step-head');
  const first = step.actions[0];
  label.append(element('strong', step.sequence + '. ' + (phaseLabel[step.phase] ?? step.phase)),
    element('span', ms(step.timing?.ms)));
  if (first) label.append(element('span', (first.op ?? 'Field') + ' · ' + first.id),
    first.error ? element('span', 'Failed', 'status status-warn') :
      element('span', first.verified ? 'Matched' : 'Unproven', first.verified ? 'status status-pass' : 'status status-warn'));
  const blocks = [element('h3', 'View'), element('pre', step.view?.text || 'No compiled view.'),
    element('h3', 'Diff'), step.diff ? element('pre', step.diff) : empty('No changes.')];
  if (step.actions.length) blocks.push(element('h3', 'Actions'),
    table(['Field', 'Operation', 'Asked', 'On page', 'Result'], step.actions.map(action =>
      [action.id, action.op, action.asked ?? action.value, action.onPage, errorText(action.error) ?? (action.verified ? 'Matched' : 'Unproven')])));
  if (step.phase === 'continue' && first?.proof) blocks.push(element('h3', 'Continuation proof'),
    table(['Guarded clicks', 'Network attempts', 'Blocked form submits', 'Next stage opened'],
      [[first.proof.guardClicks, first.proof.networkAttempts, first.proof.blockedFormSubmits, first.proof.changed ? 'Yes' : 'No']]));
  if (step.bindings?.length) blocks.push(element('h3', 'Bindings'),
    table(['Question', 'Binding', 'Source', 'State'], step.bindings.map(binding => [binding.question, binding.binding, binding.source, binding.state ? status(binding.state) : null])));
  if (step.repair) blocks.push(element('h3', 'Repair'),
    table(['Section', 'Status', 'Failed step', 'Outcome'], [[step.repair.section, status(step.repair.status),
      step.repair.failed?.reason, errorText(step.repair.error) ?? 'Proved']]));
  if (step.timing) blocks.push(timingTable({ [step.phase]: step.timing, screenshot: step.screenshot?.timing }));
  blocks.push(screenshotStep(step));
  return details(label, blocks);
}

function approvalForm(proposal, image) {
  const form = element('form', undefined, 'approval-form');
  const input = Object.assign(element('input'), {
    id: 'approver-credential', type: 'password', autocomplete: 'off', required: true,
  });
  const label = Object.assign(element('label', 'Approver credential'), { htmlFor: input.id });
  const approve = Object.assign(element('button', 'Approve and commit'), { type: 'submit', disabled: true });
  const reject = Object.assign(element('button', 'Reject proposal'), { type: 'submit' });
  const feedback = element('p', '', 'status-warn');
  feedback.setAttribute('role', 'status');
  let loaded = false;
  image.addEventListener('load', () => { loaded = true; approve.disabled = false; });
  form.append(label, input, element('p', 'Use the credential from your local approver-token file.', 'muted'),
    approve, reject, feedback);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const rejecting = event.submitter === reject;
    if (reject.disabled || (!rejecting && !loaded)) return;
    const credential = input.value.trim();
    input.value = '';
    approve.disabled = reject.disabled = true;
    feedback.textContent = '';
    let issued = false;
    try {
      const response = await api('/v1/approvals', false, {
        method: rejecting ? 'DELETE' : 'POST', credential, body: { proposalId: proposal.id },
      });
      if (!rejecting) {
        issued = true;
        await api('/v1/commit', false, { method: 'POST', body: { token: response.token } });
      }
      if (form.isConnected) render();
    } catch (error) {
      if (!form.isConnected) return;
      feedback.textContent = error.message;
      if (issued) { render(); return; }
      if (['page_changed', 'proposal_expired', 'commit_loopback_only', 'approval_exists',
        'commit_host_not_allowlisted', 'commit_url_not_allowlisted', 'commit_allowlist_invalid'].includes(error.code)) return;
      approve.disabled = !loaded;
      reject.disabled = false;
      input.focus();
    }
  });
  return form;
}

function approvalTrace(run) {
  const { proposal } = run;
  const { control } = proposal;
  const heading = Object.assign(element('h2', 'Commit proposal'), { id: 'commit-proposal' });
  const panel = element('section', undefined, 'approval-panel');
  panel.setAttribute('aria-labelledby', heading.id);
  panel.append(heading, table(['Target URL', 'Commit control', 'Locator'], [[
    link(proposal.url, proposal.url), control.label, code(typeof control.locator === 'string' ? control.locator : JSON.stringify(control.locator)),
  ]]));
  if (proposal.mode === 'dry') panel.append(table(['Submit endpoint', 'Method'], [[proposal.document.endpoint, 'POST']]));
  if (proposal.proof) {
    const rows = new Map(proposal.proof.rows.map(row => [row.key, row]));
    panel.append(element('h3', 'Fields to be written'), table(['Field', 'Asked', 'On page'], proposal.proof.values.map(([name, , type, value]) => {
      const row = rows.get(name);
      const display = value => value === '' ? 'Empty' : value;
      if (proposal.mode === 'dry') {
        if (type === 'file') return [row?.label ?? name, row?.asked ?? null,
          value.map(([filename, bytes]) => filename + ' (' + bytes + ' bytes)').join(', ') || 'Empty'];
      }
      return [row?.label ?? name, row?.asked === undefined ? 'Not supplied' : display(row.asked), display(value)];
    })));
  }
  const image = Object.assign(element('img'), { alt: proposal.proof ? 'Full-page screenshot' : 'Browser viewport' });
  const preview = element('div', undefined, 'approval-capture');
  preview.tabIndex = 0;
  preview.setAttribute('role', 'group');
  preview.setAttribute('aria-label', image.alt);
  const unavailable = empty('Loading screenshot…');
  preview.append(unavailable);
  panel.append(element('h3', image.alt), preview);
  api(proposal.screenshot, true).then(blob => {
    if (!preview.isConnected) return;
    const url = URL.createObjectURL(blob);
    images.add(url);
    image.src = url;
    preview.replaceChildren(image);
  }).catch(error => { unavailable.textContent = error.message; });
  image.addEventListener('error', () => {
    unavailable.textContent = 'The screenshot could not be displayed.';
    preview.replaceChildren(unavailable);
  });

  const events = run.steps.flatMap(step => {
    if (step.approval) return step.approval.status === 'rejected' ?
      [['Rejected', step.approval.issuedAt, null, null]] :
      [['Approved', step.approval.issuedAt, 'Expires ' + step.approval.expiresAt, null]];
    if (step.commit) {
      const { status: result, at, error, network } = step.commit;
      return [['Commit', at, result === 'finish_manually' || result === 'submitted' ? status(result) : error ?? result,
        network && [network.method, network.url, network.status ?? network.outcome].join(' ')]];
    }
    return [];
  });
  if (events.length) panel.append(table(['Event', 'Time', 'Result', 'Network'], events));
  else if (proposal.proof) panel.append(approvalForm(proposal, image));
  for (const step of run.steps.filter(step => step.commit?.postingUrl)) {
    const commit = step.commit;
    const blocks = [table(['Approval ID', 'Proof hash', 'Outcome', 'Elapsed'], [[code(commit.approvalId), code(commit.proofHash),
      status(commit.status), ms(commit.total?.ms)]])];
    if (commit.status === 'finish_manually' || run.status === 'finish_manually' && commit.status === 'checking') {
      blocks.push(empty(commit.error === 'captcha_interactive' ? 'Complete the verification on the posting site.' :
        'Check the posting site for an existing application before submitting.'));
    }
    if (commit.requests.length) blocks.push(table(['Method', 'URL', 'Kind', 'Response', 'Elapsed'],
      commit.requests.map(request => [request.method, request.url, request.kind, request.status ?? request.outcome, ms(request.elapsedMs)])));
    if (commit.receipt) {
      blocks.push(element('h3', 'Confirmation'), link(commit.receipt.url, commit.receipt.url),
        element('p', commit.receipt.text), screenshotStep(step));
    }
    panel.append(...blocks);
  }
  panel.append(details(element('span', 'Proposal hashes and control structure'), [element('pre', JSON.stringify({
    id: proposal.id, fingerprint: proposal.fingerprint, proofHash: proposal.proofHash, structuralKey: control.structuralKey,
  }, null, 2))]));
  return panel;
}

function agentRunPage(run) {
  const agent = run.agent;
  if (!agent) {
    screen.append(empty(run.error ?? 'The agent run is open.'));
    return;
  }
  const cost = agent.costUsd == null ? null : '$' + agent.costUsd.toFixed(4);
  screen.append(element('p', agent.task), section('Model and timing', [table(
    ['Model', 'Startup', 'Task', 'Total', 'Tool calls', 'Input tokens', 'Output tokens', 'Cost estimate'],
    [[agent.model, ms(agent.startupMs), ms(agent.taskMs), ms(agent.totalMs), agent.toolCalls,
      agent.tokens.input, agent.tokens.output, cost]])]));
  if (agent.error || agent.evaluationError) screen.append(section('Failure', [element('p', agent.error ?? agent.evaluationError)]));
  if (agent.evaluation) screen.append(section('Evaluation', [element('pre', JSON.stringify(agent.evaluation, null, 2))]));
  if (agent.answer) screen.append(section('Final answer', [element('pre', agent.answer)]));
  const steps = run.steps.map(step => {
    const name = step.tool?.name ?? 'Model';
    const contents = step.tool ?? step.usage ?? step.error;
    return details(element('span', step.sequence + '. ' + name + ' · ' + ms(step.timing?.ms)),
      contents ? [element('pre', JSON.stringify(contents, null, 2))] : []);
  });
  screen.append(section('Step timeline', steps, 'No steps recorded.'));
}

function runPage(run) {
  const crumbs = element('p', undefined, 'crumb');
  crumbs.append(['do', 'extract', 'agent'].includes(run.kind) ? link('Runs', '#runs') : link('Sites', '#sites'),
    ' / ', link(run.host, hostHash(run.host)));
  screen.append(crumbs, element('h1', 'Run ' + run.id.slice(0, 8)));
  const meta = element('p', undefined, 'meta');
  meta.append(status(run.status), ' · ', new Date(run.startedAt).toLocaleString(), ' · ', run.url);
  screen.append(meta);
  if (run.kind === 'agent') return agentRunPage(run);
  if (run.proposal) screen.append(approvalTrace(run));
  const audit = run.safety && section('Submission audit', [table(['Submits', 'Commit clicks', 'Blocked form submits', 'Released writes'],
    [[run.safety.submits, run.safety.commitClicks, run.safety.blockedFormSubmits, run.safety.writesReleased]])]);
  const isTask = run.taskId || run.screenshot;
  if (isTask && audit) screen.append(audit);
  if (run.proposalRefusal) screen.append(empty(run.proposalRefusal.message));
  if (run.kind === 'navigate' && run.path) return navigationRun(run);
  if (run.kind === 'do') {
    screen.append(element('p', run.goal));
    if (run.stop) screen.append(element('p', 'Stopped before ' + run.stop.label));
    screen.append(section('Path', [table(['Action', 'From', 'To', 'Source', 'Proof'], (run.path ?? []).map(step => [
      step.op === 'fill' ? 'Fill' : phaseLabel[step.op] ?? step.op, step.from, step.to ?? step.url ?? step.step,
      step.op === 'fill' && run.cache?.find(stage => stage.step === step.step)?.whole ? 'Cache' : step.source,
      step.proof?.label ?? step.label ?? step.proof?.heading ?? (Array.isArray(step.proof) ? step.proof.length : null),
    ]))]));
  }
  const extracted = run.kind === 'extract' ? run : run.result;
  if (extracted) screen.append(section('Extracted values', extracted.proof?.length ?
    [table(['Path', 'Value', 'Node', 'Page text'], extracted.proof.map(row =>
      [row.path, valueAt(extracted.data, row.path), row.node.backendNodeId, row.text]))] : [], 'No extracted values.'));
  if (run.kind !== 'extract') {
    const proof = run.proof ?? [];
    screen.append(section('Field proof', proof.length ? [table(['Question', 'Kind', 'Asked', 'On page', 'Match'], proof.map(field => [
      field.label || 'Field ' + field.id, field.kind, field.asked, field.onPage,
      field.match ? status('matched') : errorText(field.reason),
    ]))] : [], 'No field proof.'));
    const needs = element('ul');
    needs.append(...(run.needs ?? []).map(question => element('li', typeof question === 'string' ? question : question.field)));
    screen.append(section('Unanswered fields', needs.childElementCount ? [needs] : [], 'No unanswered fields recorded.'));
  }
  screen.append(section('Step timeline', run.steps.map(timelineStep), 'No steps recorded.'));
  const timings = { ...run.timings };
  const modelErrors = [];
  for (const [index, round] of (run.rounds ?? []).entries()) {
    timings['model ' + (index + 1)] = round.timing;
    if (round.startupTiming) timings['model startup ' + (index + 1)] = round.startupTiming;
    if (round.error) modelErrors.push(element('p', 'Model call ' + (index + 1) + ' · ' + errorText(round.error)));
  }
  screen.append(section('Timings and load', [timingTable(timings), ...modelErrors]));
  if (audit && !isTask) screen.append(audit);
  if (run.failure) screen.append(section('Failure', [element('p', failureText(run.failure))]));
}

const taskNames = { discovering: 'Reading boards', ranking: 'Ranking roles', applying: 'Filling applications', clustering: 'Grouping questions',
  refilling: 'Refilling applications', complete: 'Complete', limited: 'Stopped at limit' };
const taskLink = task => '#tasks/' + encodeURIComponent(task.id);

function tasksPage({ tasks }) {
  screen.append(element('h1', 'Tasks'));
  screen.append(tasks.length ? table(['Task', 'State', 'Boards read', 'At submit control'], tasks.map(task => [
    link(task.goal, taskLink(task)), taskNames[task.status], task.progress.boardsRead, task.progress.atBoundary,
  ])) : empty('No tasks yet.'));
  const form = element('form', undefined, 'task-start');
  const input = Object.assign(element('input'), { id: 'task-file', type: 'file', accept: 'application/json,.json', required: true });
  const button = Object.assign(element('button', 'Start task'), { type: 'submit' });
  form.append(Object.assign(element('label', 'Task JSON file'), { htmlFor: input.id }), input, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      const data = JSON.parse(await input.files[0].text());
      const task = await api('/v1/tasks', false, { method: 'POST', body: data });
      location.hash = taskLink(task);
    } catch (error) {
      button.disabled = false;
      showMessage(error.message);
    }
  });
  screen.append(form);
}

function answerInput(group) {
  if (group.options?.length || group.kind === 'toggle') {
    const input = element('select');
    input.append(Object.assign(element('option', 'Choose an answer'), { value: '' }));
    for (const option of group.options?.length ? group.options : ['Yes', 'No']) {
      input.append(Object.assign(element('option', option), { value: option }));
    }
    return input;
  }
  if (group.type === 'date') return Object.assign(element('input'), { type: 'date' });
  return Object.assign(element('textarea'), { rows: 2, maxLength: 2000 });
}

function answersForm(task, refresh) {
  const groups = task.answersNeeded;
  if (task.status === 'refilling') return empty('Refilling applications with your answers…');
  if (task.status !== 'complete') return empty('Answers open after the current pass.');
  if (!groups.length) return empty('No unanswered questions.');
  const occurrences = groups.reduce((count, group) => count + group.occurrences.length, 0);
  const form = element('form', undefined, 'task-answers');
  form.autocomplete = 'off';
  const initial = element('div');
  const more = element('div');
  const rows = new Map();
  groups.forEach((group, index) => {
    const row = element('div', undefined, 'answer-row');
    const input = answerInput(group);
    input.id = 'answer-' + group.id;
    const label = Object.assign(element('label', group.question), { htmlFor: input.id });
    const names = [...new Set(group.occurrences.map(occurrence => occurrence.company))];
    const count = new Set(group.occurrences.map(occurrence => occurrence.applicationId)).size;
    row.append(label, empty(countLabel(count, 'application') + ' · ' + names.join(', ')));
    if (group.variants?.length > 1) {
      const variants = element('ul', undefined, 'answer-variants');
      for (const variant of group.variants) {
        const item = element('li', variant.question);
        if (variant.options?.length) item.append(empty(variant.options.join(' · ')));
        variants.append(item);
      }
      const wordings = details(element('span', countLabel(group.variants.length, 'wording variant')), [variants]);
      wordings.open = true;
      row.append(wordings);
    }
    row.append(input);
    rows.set(group, input);
    (index < 5 ? initial : more).append(row);
  });
  const button = Object.assign(element('button', 'Save answers and refill'), { type: 'submit', disabled: true });
  const notice = element('p', undefined, 'muted');
  notice.setAttribute('role', 'status');
  const fields = () => Object.fromEntries([...rows].filter(([, input]) => input.value.trim()).map(([group, input]) =>
    [group.id, group.kind === 'toggle' ? input.value === 'Yes' : input.value.trim()]));
  form.addEventListener('input', () => { button.disabled = !Object.keys(fields()).length; });
  form.append(empty(countLabel(occurrences, 'unanswered field') + ' across ' + countLabel(groups.length, 'question')), initial);
  if (more.childElementCount) form.append(details(element('span', countLabel(more.childElementCount, 'more question')), [more]));
  form.append(button, notice);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await api('/v1/tasks/' + task.id + '/answers', false, { method: 'POST', body: { answers: fields() } });
      await refresh();
    } catch (error) {
      notice.textContent = error.message;
      button.disabled = false;
    }
  });
  return form;
}

function applicationQueue(task) {
  return task.applications.length ? table(['Role', 'Proof', 'Unanswered'], task.applications.map(app => {
    const name = element('div');
    name.append(app.runId ? link(app.title, '#runs/' + app.runId) : element('span', app.title),
      element('div', [app.company, app.location].filter(Boolean).join(' · '), 'muted'));
    if (app.fitReasons?.length) name.append(details(element('span', 'Why this role'), [
      element('p', app.fitReasons.join('. ') + '.', 'muted'),
    ]));
    const state = app.refill === 'running' ? 'Refilling' : app.refill === 'pending' ? 'Refill queued' :
      ['failed', 'skipped'].includes(app.refill) ? 'Refill skipped' : ['failed', 'skipped'].includes(app.status) ? 'Skipped' :
      app.runId ? (app.proof.asked === app.proof.matched && app.proof.asked > 0 ? 'Proved' : 'Partial proof') :
      app.status === 'running' ? 'Filling' : 'Queued';
    return [name, state, app.needs ? app.needs.length : null];
  })) : empty('Applications appear after ranking.');
}

function taskPage(first, request) {
  const crumb = element('p', undefined, 'crumb');
  crumb.append(link('Tasks', '#tasks'));
  screen.append(crumb, element('h1', first.goal));
  const progress = element('div');
  progress.setAttribute('aria-live', 'polite');
  screen.append(progress);
  const columns = element('div', undefined, 'task-columns');
  const queue = element('div');
  const answers = element('div');
  const results = element('div');
  columns.append(section('Approval queue', [queue]), section('Application questions', [answers]));
  screen.append(columns, results);

  let revision;
  let formRevision;
  let outcome;
  let refreshCount = 0;
  function draw(task) {
    const p = task.progress;
    const key = JSON.stringify([task.updatedAt, task.status, p]);
    if (revision === key) return;
    revision = key;
    const counts = element('dl', undefined, 'metrics');
    for (const [name, value] of [
      ['Boards checked', p.boardsDone + ' / ' + p.boards], ['Roles found', p.rolesFound], ['Kept', p.rolesKept],
      ...(task.applications.length ? [['Companies in queue', new Set(task.applications.map(app => app.company)).size]] : []),
      ['Applications done', p.applicationsDone + ' / ' + p.rolesKept], ['At submit control', p.atBoundary],
      ...(p.refills ? [['Refills', p.refillsDone + ' / ' + p.refills]] : []),
    ]) {
      const item = element('div');
      item.append(element('dt', name), element('dd', value));
      counts.append(item);
    }
    progress.replaceChildren(element('p', taskNames[task.status], 'meta'), counts);
    if (task.error) progress.append(empty(task.error.message));
    queue.replaceChildren(applicationQueue(task));
    const formKey = task.status + ':' + task.answersNeeded.map(group => group.id).join(',');
    if (formKey !== formRevision) {
      formRevision = formKey;
      answers.replaceChildren(answersForm(task, refresh));
    }
    if (outcome !== task.status) {
      outcome = task.status;
      results.replaceChildren();
      if (task.status === 'complete' || task.status === 'limited') {
        results.append(details(element('span', 'Board results'), [table(['Board', 'Roles', 'Result'],
          task.boards.map(board => [board.url, board.roleCount, board.error ?? 'Read']))]));
      }
    }
  }

  async function refresh() {
    const sequence = ++refreshCount;
    clearTimeout(healthTimer);
    try {
      const task = await api('/v1/tasks/' + first.id);
      if (request !== generation || sequence !== refreshCount) return;
      draw(task);
      showMessage();
    } catch (error) {
      if (request !== generation || sequence !== refreshCount) return;
      showMessage(error.message);
    }
    if (request === generation && sequence === refreshCount) healthTimer = setTimeout(refresh, 850);
  }
  draw(first);
  healthTimer = setTimeout(refresh, 850);
}

function showMessage(text = '') {
  message.textContent = errorText(text);
  message.hidden = !text;
}

function leadsPage(first, request) {
  const columns = [['name', 'Business'], ['location', 'Location'], ['rating', 'Rating'], ['website', 'Website'],
    ['osm', 'OpenStreetMap'], ['email', 'Email'], ['phone', 'Phone'], ['contactForm', 'Contact form']];
  function proof(cell) {
    if (!cell?.value) return '';
    const url = URL.parse(cell.url ?? '');
    if (url?.protocol !== 'https:') return cell.value;
    return details(link(cell.value, url.href), [element('p', cell.proof)]);
  }
  const panel = element('div');
  screen.append(element('h1', first.title || 'Leads'), panel);
  let previous;
  function draw(result) {
    const key = JSON.stringify(result);
    if (key === previous) return;
    previous = key;
    const rows = result.rows ?? [];
    const visibleColumns = columns.filter(([key]) => !['rating', 'website'].includes(key) || rows.some(row => row[key]?.value));
    panel.replaceChildren(element('p', result.status || rows.length + ' businesses', 'meta'),
      rows.length ? table(visibleColumns.map(([, label]) => label),
        rows.map(row => visibleColumns.map(([key]) => proof(row[key])))) : empty('No businesses recorded.'));
  }
  async function refresh() {
    if (request !== generation) return;
    try {
      const result = await api('/v1/leads');
      if (request === generation) draw(result);
    } catch (error) {
      if (request === generation) showMessage(error.message);
    }
    if (request === generation) healthTimer = setTimeout(refresh, 1800);
  }
  draw(first);
  healthTimer = setTimeout(refresh, 1800);
}

async function render() {
  const request = ++generation;
  clearTimeout(healthTimer);
  for (const image of images) URL.revokeObjectURL(image);
  images.clear();
  screen.replaceChildren();
  showMessage();
  const hasToken = Boolean(sessionStorage.getItem(tokenKey));
  auth.hidden = hasToken;
  lock.hidden = !hasToken;
  if (!hasToken) return;
  showMessage('Loading…');
  try {
    const [page, id] = location.hash.slice(1).split('/');
    for (const link of document.querySelectorAll('.top nav a')) {
      if (link.hash === '#' + (page || 'sites')) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const paths = page === 'leads' ? ['/v1/leads'] : page === 'tasks' ? [id ? '/v1/tasks/' + id : '/v1/tasks'] : page === 'site-map' ? ['/v1/site-map'] : page === 'runs' ?
      id ? ['/v1/runs/' + id] : ['/v1/runs?kind=do', '/v1/runs?kind=extract', '/v1/runs?kind=agent'] :
      page === 'sites' && id ? ['/v1/sites/' + id] : ['/v1/sites', '/v1/health'];
    const [result, secondary, tertiary] = await Promise.all(paths.map(path => api(path)));
    if (request !== generation) return;
    showMessage();
    if (page === 'leads') leadsPage(result, request);
    else if (page === 'tasks' && id) taskPage(result, request);
    else if (page === 'tasks') tasksPage(result);
    else if (page === 'site-map') siteMapPage(result);
    else if (page === 'runs' && id) runPage(result);
    else if (page === 'runs') goalRunsPage(result, secondary, tertiary);
    else if (page === 'sites' && id) sitePage(result);
    else sitesPage(result, secondary, request);
  } catch (error) {
    if (request !== generation) return;
    if (error.status === 401) {
      sessionStorage.removeItem(tokenKey);
      auth.hidden = false;
      lock.hidden = true;
    }
    showMessage(error.message);
  }
}

auth.addEventListener('submit', event => {
  event.preventDefault();
  sessionStorage.setItem(tokenKey, tokenInput.value.trim());
  tokenInput.value = '';
  render();
});
lock.addEventListener('click', () => {
  sessionStorage.removeItem(tokenKey);
  render();
});
window.addEventListener('hashchange', render);
render();
