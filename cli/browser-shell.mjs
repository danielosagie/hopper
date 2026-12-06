import { realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureUploads } from '../server/posting-files.mjs';

const fixtureDirectory = fileURLToPath(new URL('../fixtures/', import.meta.url));
const commands = {
  open: ['<url>', 'Open a loopback or bundled fixture in a fresh session.', 1],
  snapshot: ['[--full]', 'Show the numbered page view. Use --full for more rows.', 0],
  click: ['<id>', 'Click a visible control.', 1],
  fill: ['<id> <text>', 'Replace the value of an editable control.', 2],
  choose: ['<id> <option>', 'Select an option by its visible label.', 2],
  check: ['<id>', 'Check a checkbox or toggle.', 1],
  upload: ['<id> <path>', 'Select the bundled fixtures/anorha-test.pdf or fixtures/anorha-test.png by path.', 2],
  press: ['<key>', 'Send a key such as Tab, Escape, Enter or ArrowDown to the focused control.', 1],
  read: ['<id|text>', 'Read a visible ref, control ID or text matches.', 1],
  done: ['<summary>', 'Record your summary and check the browser guard.', 1],
  exec: ['< program.js', 'Run guarded async JavaScript from stdin. Use await see(), find(), read(), options(), box(), canvasPixels(), fill(), choose(), check(), date(), upload(), goTo(), settle() or expect(). Use page.act() or page locators for browser actions. Use return to print a value.', 1],
  close: ['', 'Close the current browser session.', 0],
};
export const idPattern = /^(?:n)?[1-9]\d*$/;
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const rowLabel = label => label.replace(/ = .*$/, '').trim();
export const isBrowserShellCommand = command => Object.hasOwn(commands, command);
export const browserShellUsage = ({ singleStep = false } = {}) => Object.keys(commands)
  .filter(command => command !== 'exec' || !singleStep)
  .map(command => '  hopper ' + command + (commands[command][0] ? ' ' + commands[command][0] : '')).join('\n');

export function commandHelp(command, singleStep) {
  const [syntax, description] = commands[command];
  if (command === 'exec' && singleStep) return 'This session accepts single-step commands. Run hopper --help.';
  return ['Usage: hopper ' + command + (syntax && ' ' + syntax), description,
    ...command === 'fill' ? ['Legacy form: hopper fill <url> --data file.json'] : [],
    ...command === 'exec' ? ["Example: printf '%s\\n' 'return (await see()).text;' | hopper exec"] : [],
  ].join('\n');
}

function snapshotRows(view) {
  return (view ?? '').split('\n').flatMap(line => {
    const row = line.match(/^(n\d+)(?: (\d+))? (.+)$/);
    return row ? [{ ref: row[1], id: row[2], label: row[3], line }] : [];
  });
}

export function failure(message, next = 'hopper snapshot', extra) {
  return { ...extra, ok: false, message, next };
}

export function browserShellActionError(result) {
  return result.proof?.find(row => row.error)?.error;
}

export async function browserShellFailure(result, command, args, { view, refresh, onView } = {}) {
  const { data, proof, needs } = result;
  const message = data?.failure?.error ?? result.error?.message ?? browserShellActionError(result) ?? 'The browser action failed.';
  const target = idPattern.test(args[0] ?? '') &&
    ['click', 'fill', 'choose', 'check', 'upload', 'read'].includes(command);
  const prior = target && snapshotRows(view).find(row => row.ref === args[0] || row.id === args[0]);
  const suggestions = data?.failure?.saw;
  const candidates = Array.isArray(suggestions) && suggestions.every(row => row?.ref)
    ? suggestions.map(row => [row.ref, row.role, row.label].filter(Boolean).join(' ')) : [];
  let next = 'hopper snapshot';
  if (refresh && (target || command === 'exec')) {
    const current = await refresh().catch(() => null) || data?.view;
    const rows = snapshotRows(current);
    const matches = prior ? rows.filter(row => rowLabel(row.label) === rowLabel(prior.label) || row.ref === prior.ref) : [];
    candidates.push(...(matches.length ? matches : rows).slice(0, 8).map(row => row.line));
    if (prior && matches.length === 1 && matches[0].ref !== prior.ref && !needs?.length &&
        /target is unavailable|no longer visible/i.test(message) && !/guarded|covered/.test(matches[0].label)) {
      next = ['hopper', command, matches[0].ref, ...args.slice(1).map(quote)].join(' ');
    } else if (target && matches.length === 1) {
      next = 'hopper read ' + matches[0].ref;
    }
    if (current) onView?.(current);
  }
  return failure(message, next, {
    proof: proof?.map(({ timing, ...row }) => row), candidates: [...new Set(candidates)], diff: data?.diff, guard: data?.guard, details: data?.failure,
  });
}

export function createBrowserShell(api, { singleStep = false } = {}) {
  let sessionId;
  let view;
  const snapshot = options => api.see({ sessionId, interactive: true, ...options });

  const failed = (result, command, args) => browserShellFailure(result, command, args, {
    view, refresh: sessionId && (async () => (await snapshot())?.data?.text),
    onView: current => { view = current; },
  });

  async function close() {
    if (sessionId) await api.close(sessionId).catch(error => { if (error.status !== 404) throw error; });
    sessionId = undefined;
    view = undefined;
  }

  async function call(command, args) {
    if (!isBrowserShellCommand(command)) return failure('Unknown command.', 'hopper --help');
    if (singleStep && command === 'exec') return failure('This session accepts single-step commands.', 'hopper --help');
    if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string') ||
        !(args.length === commands[command][2] || command === 'snapshot' && args.length === 1 && args[0] === '--full')) {
      return failure('Check the command arguments.', 'hopper ' + command + ' --help');
    }
    if (command === 'done' && !args[0].trim()) return failure('Provide a summary.', 'hopper done --help');
    if (command === 'open') {
      const opened = await api.see({ url: args[0], interactive: true });
      if (!opened.ok) return failure(opened.error.message, 'hopper open --help', { proof: opened.proof });
      await close();
      sessionId = opened.data.sessionId;
      view = opened.data.text;
      return { ok: true, proof: opened.proof, view, sessionId };
    }
    if (command === 'close') {
      await close();
      return { ok: true, message: 'Session closed.' };
    }
    if (!sessionId) return failure('Open a fixture first.', 'hopper open --help');
    if (command === 'snapshot') {
      const current = await snapshot({ detail: args.length ? 'full' : 'normal' });
      if (!current.ok) return failed(current, command, args);
      view = current.data.text;
      return { ok: true, proof: current.proof, view };
    }
    const [first, second] = args;
    let result;
    if (command === 'exec') {
      result = await api.interact('execute', { sessionId, code: first });
    } else if (command === 'read' && idPattern.test(first)) {
      const target = first.startsWith('n') ? first : Number(first);
      const read = await api.interact('execute', { sessionId, code: 'return await read(' + JSON.stringify(target) + ');' });
      result = read.ok ? { ...read, proof: [{ op: 'read', target, verified: true }] } : read;
    } else {
      let action;
      if (command === 'press') action = { op: command, key: first };
      else if (command === 'done') action = { op: 'read' };
      else if (command === 'read') action = { op: 'read', value: first };
      else {
        if (!idPattern.test(first)) return failure('Use a visible ID or ref.', 'hopper snapshot',
          { candidates: snapshotRows(view).slice(0, 8).map(row => row.line) });
        const target = first.startsWith('n') ? { ref: first } : { id: Number(first) };
        if (command === 'upload') {
          const name = basename(second);
          if (!fixtureUploads.has(name) ||
              await realpath(second).catch(() => null) !== await realpath(join(fixtureDirectory, name))) {
            return failure('Choose a bundled synthetic upload.', 'hopper upload --help');
          }
          action = { op: command, ...target, value: name };
        } else {
          action = { op: command, ...target, value: command === 'check' ? true : second };
        }
      }
      result = await api.interact('act', { sessionId, ...action });
    }
    if (!result.ok) {
      if (result.error?.code === 'not_found') {
        sessionId = undefined;
        view = undefined;
        return failure('The browser session ended.', 'hopper open --help');
      }
      return failed(result, command, args);
    }
    if (command !== 'exec' && browserShellActionError(result)) return failed(result, command, args);
    const { data, proof } = result;
    const changes = new Map(snapshotRows(view).map(row => [row.ref, row.line]));
    for (const line of (data.diff ?? '').split('\n')) {
      if (line.startsWith('- ')) changes.delete(line.split(' ', 3)[1]);
      if (line.startsWith('+ ')) {
        for (const row of snapshotRows(line.slice(2))) changes.set(row.ref, row.line);
      }
    }
    for (const row of snapshotRows(data.view)) changes.set(row.ref, row.line);
    view = [...changes.values()].join('\n');
    if (command === 'done') {
      return { ok: true, summary: first, guard: data.guard, diff: data.diff, proof: [{ op: 'done', guardVerified: data.guard?.safetyVerified === true }] };
    }
    return { ok: true, proof: proof.map(({ timing, ...row }) => row), diff: data.diff, guard: data.guard,
      result: data.result, planId: data.planId,
      ...command === 'exec' && { statements: data.statements },
    };
  }
  return { call, close };
}
