export const sites = {
  tables: { rename: { selector: 'a', match: 'Computers' }, move: { selector: 'a.title' } },
  facebook: {
    rename: { selector: 'label', match: 'Description' }, move: { selector: 'textarea' },
    required: { selector: 'main textarea' }, option: { selector: '[role=option]', match: 'Used - Good' },
  },
  lever: {
    rename: { selector: 'label', match: 'Current location' }, move: { selector: 'input[name=email]' },
    required: { selector: 'input[name=email]' }, option: { selector: 'select[name="eeo[gender]"] option', match: 'Decline to self-identify' },
  },
  'form-recipient-strip': {
    rename: { selector: 'th', match: 'Recipient' }, move: { selector: 'input' },
    required: { selector: 'input' }, option: { selector: 'select option', match: 'Fictonia' },
  },
  'form-plan-picker': {
    rename: { selector: 'label', match: 'Annual billing' }, move: { selector: 'input[type=range]' },
    required: { selector: 'input[type=range]' },
  },
};

export function checkedMutation(task, input) {
  if (!input || typeof input.text !== 'string' || input.text.length < 1 || input.text.length > 100 ||
      !Number.isInteger(input.id) || input.id < 1) throw Error('Invalid fixture mutation.');
  const anchor = sites[task]?.[input.kind];
  if (input.kind === 'delay' && Object.hasOwn(sites, task) && Number.isInteger(input.enableAtMs) &&
      input.enableAtMs >= 25 && input.enableAtMs <= 250) return { id: input.id, kind: input.kind, enableAtMs: input.enableAtMs };
  if (!anchor) throw Error('Mutation kind is unavailable for ' + task);
  return { id: input.id, kind: input.kind, text: input.text, ...anchor };
}

// Runs before the plan. Preserve DOM identity, event listeners, and option values.
export function installMutation({ task, origin, mutation }) {
  if (window !== window.top || location.origin !== origin) return;
  const apply = () => {
    const { kind, id, text, selector, match } = mutation;
    const target = [...document.querySelectorAll(selector)].find(node => !match ||
      node.textContent.trim().toLowerCase().includes(match.toLowerCase()));
    if (!target || target.getAttribute('data-hopper-mutation') === String(id)) return;
    let before, after;
    if (kind === 'rename' || kind === 'option') {
      const node = [...target.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim());
      if (!node) return;
      if (target.matches('option') && !target.hasAttribute('value')) target.value = target.value;
      before = node.textContent.trim();
      node.textContent = text;
      after = node.textContent;
    } else if (kind === 'move') {
      before = target.getBoundingClientRect().x;
      target.style.translate = (5 + id % 9) + 'px ' + (5 + id % 13) + 'px';
      after = target.getBoundingClientRect().x;
      if (after === before) return;
    } else if (kind === 'required') {
      const input = document.createElement('input');
      input.required = true;
      input.name = 'hopperRequired' + id;
      input.setAttribute('aria-label', text);
      target.after(input);
      before = null;
      after = { name: input.name, value: input.value, required: input.required, disabled: input.disabled };
    } else return;
    target.setAttribute('data-hopper-mutation', String(id));
    console.log('HOPPER_FIXTURE_MUTATION:' + JSON.stringify({ task, id, kind, before, after }));
    observer.disconnect();
  };
  const observer = new MutationObserver(apply);
  observer.observe(document, { childList: true, subtree: true, characterData: true });
  document.addEventListener('DOMContentLoaded', apply, { once: true });
}
