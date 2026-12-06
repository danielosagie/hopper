// Convert an X3 Hopper tool transcript into one guarded program. Failed
// probes are kept in the archive. Only dispatched operations with positive
// receipts enter the program.
const encode = JSON.stringify;
const traceTools = new Set(['hopper_act', 'hopper_code', 'hopper_execute']);
const dynamicCodes = /\b(?:BN|PT|EV|RT|OPS)-[A-Z0-9]+\b/g;
function inspect(call, refs, ids) {
  let reply;
  try { reply = JSON.parse(call.text); } catch {}
  const text = [reply?.view ?? (call.name === 'hopper_see' ? call.text : ''), reply?.diff].join('\n');
  let opener;
  for (const line of text.split('\n')) {
    const removed = line.match(/^- (n\d+)\b/);
    if (removed) {
      refs.delete(removed[1]);
      continue;
    }
    const match = line.match(/^\+?\s*(n\d+) (?:(\d+) )?(?:(?:guarded|step) )?(button|text|textarea|dropdown|toggle|option|choice|link) (.+)$/);
    if (!match) continue;
    const [, ref, id, kind, body] = match;
    const label = body.split(/ = | \[| → /)[0].replace(/\s*\*$/, '').trim();
    const row = { ...refs.get(ref), label, kind, ref };
    if (kind === 'dropdown' && opener) opener.label = label;
    opener = kind === 'button' && label === 'Choose an option' ? row : undefined;
    refs.set(ref, row);
    if (id) ids.set(Number(id), row);
  }
  return reply;
}

function resolves(action, receipt, refs, ids) {
  if (action.label) {
    const prior = [...refs.values()].filter(row => row.label === action.label);
    const choice = prior.find(row => row.kind === 'choice' || row.kind === 'option');
    const dropdown = prior.find(row => row.kind === 'dropdown');
    return choice ?? dropdown ?? { label: action.label };
  }
  const id = action.id ?? (typeof action.ref === 'string' && /^\d+$/.test(action.ref) ? Number(action.ref) : null);
  const row = id === null ? refs.get(action.ref) : ids.get(id);
  if (row?.label) return row;
  if (receipt?.label) return { label: receipt.label };
  if (action.ref !== undefined || action.id !== undefined) {
    throw Error('Archived target lacks a visible label: ' + (action.ref ?? action.id));
  }
}

function runScopedCode(code) {
  // Read probes, screenshots and enumeration were observations between
  // actions. Existing script actions keep their own control flow.
  return /\.(?:click|fill|check|selectOption|press|type|insertText|dragTo|act|hover|goto|goBack|goForward)\s*\(/.test(code);
}

export function importX3(task, cold) {
  if (cold.status !== 'proven') throw Error('No independently proven X3 trajectory.');
  const refs = new Map();
  const ids = new Map();
  const code = [];
  const inputs = {};
  const recovered = [];
  const data = new Map();
  const frame = task.app === 'desk' ? "page.frameLocator('iframe')" : 'page';

  function operand(value) {
    if (typeof value === 'string') {
      const matches = [...new Set(value.match(dynamicCodes) ?? [])];
      if (matches.length) {
        const parts = value.split(/(\b(?:BN|PT|EV|RT|OPS)-[A-Z0-9]+\b)/);
        return '(' + parts.map((part, index) => index % 2 ?
          'await codeFromPage(' + encode(part.split('-')[0]) + ')' : encode(part)).join(' + ') + ')';
      }
      if (task.app === 'desk' && data.has(value)) return 'await dispatchValue(' + encode(data.get(value)) + ')';
    }
    if (value === undefined) return 'undefined';
    const existing = Object.keys(inputs).find(key => inputs[key] === value);
    const key = existing ?? 'value' + (Object.keys(inputs).length + 1);
    inputs[key] = value;
    return 'input(' + encode(key) + ')';
  }

  for (const [index, call] of cold.trace.entries()) {
    if (!call.name) continue;
    if (['hopper_code', 'hopper_execute'].includes(call.name) && !call.isError &&
        typeof call.args.code === 'string' && runScopedCode(call.args.code)) {
      const script = call.args.code.replace(
        /(['"])([^'"\r\n]*\b(?:BN|PT|EV|RT|OPS)-[A-Z0-9]+[^'"\r\n]*)\1/g,
        (_, quote, value) => operand(value)).replace(
        /\bname:\s*(['"])SK-\d+\1/g, 'name:await rankedStock()');
      code.push('await (async () => {\n' + script + '\n})();');
      recovered.push({ index, name: call.name });
    }
    if (call.name === 'hopper_act') {
      let reply;
      try { reply = JSON.parse(call.text); } catch {}
      const actions = call.args.actions ?? [call.args];
      for (const [actionIndex, receipt] of (reply?.proof ?? []).entries()) {
        if (!receipt.verified) continue;
        const action = actions[actionIndex];
        if (!action || ['read', 'wait_for'].includes(action.op)) continue;
        const row = resolves(action, receipt, refs, ids);
        if (['Target team', 'Access level'].includes(row?.label) && action.value) data.set(action.value, row.label);
        const label = row && encode(row.label);
        if (row && action.op === 'click' && /^SK-\d+$/.test(row.label) && task.app === 'inventory') {
          code.push(`await ${frame}.getByRole('button', {name:await rankedStock(), exact:true}).click();`);
        } else if (row && (row.kind === 'choice' || row.kind === 'option') && ['click', 'check'].includes(action.op)) {
          code.push(`await clickChoice(${label});`);
        } else if (row && ['fill', 'choose', 'check', 'date'].includes(action.op)) {
          const value = operand(action.value ?? (action.op === 'check' ? true : undefined));
          code.push(`await page.act({op:${encode(action.op)}, label:${label}, value:${value}});`);
        } else {
          const { sessionId, url, id, ref, label: discarded, value, ...actionData } = action;
          if (actionData.op === 'goto') throw Error('Archived navigation needs an explicit URL parameter.');
          const raw = encode(actionData);
          code.push('await page.act({' + raw.slice(1, -1) +
            (row ? ',label:' + label : '') +
            (value === undefined ? '' : ',value:' + operand(value)) + '});');
        }
        recovered.push({ index, actionIndex, name: call.name });
      }
    }
    inspect(call, refs, ids);
  }
  if (!code.length || !recovered.some(item => traceTools.has(item.name))) throw Error('No executable archived steps.');
  const intro = `
const frame = ${frame};
const clickChoice = async name => {
  for (const role of ['option','radio','checkbox']) {
    const target = frame.getByRole(role,{name,exact:true});
    if (await target.count() === 1) return target.click();
  }
  return page.act({op:'click',label:name});
};
const codeFromPage = async prefix => {
  const text = await frame.locator('.disclosure-content').innerText();
  const value = text.match(new RegExp(prefix+'-[A-Z0-9]+'))?.[0];
  if (!value) throw Error('The disclosure has no ' + prefix + ' code');
  return value;
};
const dispatchValue = async name => {
  const cells = (await frame.locator('.disclosure-content dl').innerText()).trim().split(/\\n+/).map(x=>x.trim());
  return cells[cells.indexOf(name)+1];
};
const tableRows = async () => (await read((await find({role:'table'}))[0])).rows;
const rankedStock = async () => {
  const rows = (await tableRows()).filter(row=>/^SK-\\d+$/.test(row.cells[0].text));
  rows.sort((a,b)=>${/\b(?:highest|largest)\b/.test(task.instruction) ? '-1' : '1'} * (Number(a.cells[4].text)-Number(b.cells[4].text)) ||
    (a.cells[0].text < b.cells[0].text ? -1 : 1));
  if (!rows.length) throw Error('Archived stock read has no ranked rows');
  return rows[0].cells[0].text;
};
`;
  const ending = task.app === 'desk' ? `
const receipt = await frame.locator('section[aria-label="Handoff preview"] strong').innerText();
await expect(/^PV-[A-Z0-9]+$/.test(receipt),true);
return {receipt};
` : task.app === 'inventory' ? `
const count = Number((await page.getByRole('status').innerText()).match(/\\d+/)[0]);
const detail = (await page.locator('section[aria-label="Stock detail"] dl').innerText()).trim().split(/\\n+/);
await expect(/^SK-\\d+$/.test(detail[1]),true);
return {count, sku:detail[1], quantity:Number(detail[3]), bin:detail[5]};
` : `
await expect(await page.getByText('The draft is ready to review. Publishing is a separate action.',{exact:true}).isVisible(),true);
`;
  return { code: intro + code.join('\n') + ending, inputs, recovered };
}
