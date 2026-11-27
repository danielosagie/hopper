import { clean } from './observe.mjs';

const short = (value, size = 92) => clean(value).slice(0, size);
function row(c) {
  const value = typeof c.value === 'boolean' ? String(c.value) : short(c.value);
  const options = c.options.slice(0, 24).map(option => short(option, 42));
  const rest = c.options.length - options.length;
  return `${c.id} ${c.kind}${c.commit ? ' [STOP]' : ''} ${short(c.label) || '(unlabeled)'}` +
    (value && value !== short(c.label) ? ` = ${JSON.stringify(value)}` : '') +
    (c.expanded ? ' [open]' : '') + (c.kind === 'choice' && c.node.attrs.name ? ` [set=${short(c.node.attrs.name, 28)}]` : '') +
    (options.length ? ` {${options.join(' | ')}${rest ? ` | +${rest} more` : ''}}` : '');
}

function group(c) {
  return c.popup ? 'Open menu: ' + short(c.popup.attrs['aria-label'] || c.popup.attrs.role || c.popup.attrs.id || c.group) : short(c.group);
}

export function emit(controls) {
  const groups = new Map();
  for (const c of controls) {
    const name = group(c);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row(c));
  }
  return [...groups].map(([name, rows]) => `# ${name}\n${rows.join('\n')}`).join('\n');
}

export function diff(before, after) {
  const old = new Map(before.map(c => [c.id, row(c)]));
  const now = new Map(after.map(c => [c.id, row(c)]));
  const entries = [];
  for (const c of after) {
    if (!old.has(c.id)) entries.push(`+ ${now.get(c.id)}`);
    else if (old.get(c.id) !== now.get(c.id)) entries.push(`~ ${now.get(c.id)}`);
  }
  for (const c of before) if (!now.has(c.id)) entries.push(`- ${c.id}`);
  return entries.join('\n');
}
