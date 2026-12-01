export const sites = {
  tables: { rename: { selector: 'a.category-link span[itemprop=name]', match: 'Computers' }, move: { selector: 'a', match: 'Computers' } },
  facebook: {
    rename: { selector: 'label', match: 'Description' }, move: { selector: 'textarea' },
  },
  lever: {
    rename: { selector: 'label:has(input[name=email]) .application-label', match: 'Email' }, move: { selector: 'input[name=email]' },
    required: { selector: 'input[name=email]' }, option: { selector: 'select[name="eeo[gender]"] option', match: 'Decline to self-identify' },
  },
  'form-recipient-strip': {
    rename: { selector: '#name', attribute: 'aria-label' }, move: { selector: '#name' },
    required: { selector: '#name' }, option: { selector: '#region option', match: 'Fictonia' },
  },
  'form-plan-picker': {
    rename: { selector: 'label', match: 'Annual billing' }, move: { selector: 'input[type=range]' },
    required: { selector: 'input[type=range]' },
  },
};

export function checkedMutation(task, input) {
  const { id, kind, text, dx, dy, enableAtMs } = input ?? {};
  if (!Number.isInteger(id) || id < 1 || !Object.hasOwn(sites, task)) throw Error('Invalid fixture mutation.');
  if (kind === 'delay' && Number.isInteger(enableAtMs) && enableAtMs >= 25 && enableAtMs <= 250) {
    return { id, kind, enableAtMs };
  }
  const anchor = sites[task][kind];
  if (!Object.hasOwn(sites[task], kind)) throw Error('Mutation kind is unavailable for ' + task);
  if (kind === 'move' && [dx, dy].every(value => Number.isInteger(value) && Math.abs(value) <= 150) && (dx || dy)) {
    return { id, kind, dx, dy, ...anchor };
  }
  if (['rename', 'required', 'option'].includes(kind) && typeof text === 'string' && text.trim() && text.length <= 100) {
    return { id, kind, text, ...anchor };
  }
  throw Error('Invalid ' + kind + ' mutation parameters.');
}

export function replayOracle(task, kind) {
  return task === 'lever' && kind === 'required' ? 'unknown' : 'original';
}

export function mutationMatches(mutation, evidence) {
  if (!evidence || evidence.id !== mutation.id || evidence.kind !== mutation.kind) return false;
  const { before, after } = evidence;
  switch (mutation.kind) {
    case 'rename': return Boolean(before && before !== after && after === mutation.text);
    case 'option': return before?.label !== after?.label && after?.label === mutation.text && before?.value === after.value;
    case 'move': return [after?.x - before?.x - mutation.dx, after?.y - before?.y - mutation.dy]
      .every(difference => Math.abs(difference) < 0.5);
    case 'required': return after?.name === 'hopperRequired' + mutation.id && after.label === mutation.text &&
      after.value === '' && after.valueMissing && after.formOwned;
    case 'delay': return evidence.requestedMs === mutation.enableAtMs && after >= mutation.enableAtMs - 1;
    default: return false;
  }
}

// Runs before the plan. Preserve DOM identity, event listeners, and option values.
export function installMutation({ task, url, mutation }) {
  if (window !== window.top || location.href !== url) return;
  const apply = () => {
    const { kind, id, text, selector, match, attribute, dx, dy } = mutation;
    const target = [...document.querySelectorAll(selector)].find(node => !match ||
      node.textContent.trim().toLowerCase().includes(match.toLowerCase()));
    if (!target || target.getAttribute('data-hopper-mutation') === String(id)) return;
    let before, after;
    if (kind === 'rename' || kind === 'option') {
      const node = [...target.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim());
      if (kind === 'option') {
        before = { label: target.label, value: target.value };
        if (!target.hasAttribute('value')) target.value = before.value;
        target.label = text;
        target.textContent = text;
        after = { label: target.label, value: target.value };
      } else if (attribute) {
        before = target.getAttribute(attribute);
        target.setAttribute(attribute, text);
        after = target.getAttribute(attribute);
      } else {
        if (!node) return;
        before = node.textContent.trim();
        node.textContent = text;
        after = node.textContent;
      }
    } else if (kind === 'move') {
      const box = () => {
        const { x, y } = target.getBoundingClientRect();
        return { x, y };
      };
      before = box();
      target.style.translate = `${dx}px ${dy}px`;
      after = box();
      if (after.x === before.x && after.y === before.y && getComputedStyle(target).display === 'inline') {
        target.style.position = 'relative';
        target.style.left = dx + 'px';
        target.style.top = dy + 'px';
        after = box();
      }
    } else if (kind === 'required') {
      if (!target.form) return;
      const input = document.createElement('input');
      input.required = true;
      input.name = 'hopperRequired' + id;
      input.setAttribute('aria-label', text);
      target.after(input);
      before = null;
      after = { name: input.name, label: input.getAttribute('aria-label'), value: input.value,
        valueMissing: input.validity.valueMissing, formOwned: input.form === target.form };
    } else return;
    target.setAttribute('data-hopper-mutation', String(id));
    console.log('HOPPER_FIXTURE_MUTATION:' + JSON.stringify({ task, id, kind, before, after }));
    observer.disconnect();
  };
  const observer = new MutationObserver(apply);
  observer.observe(document, { childList: true, subtree: true, characterData: true });
  document.addEventListener('DOMContentLoaded', apply, { once: true });
}
