// Runs before site scripts. Rechecks the actual element path, including a shadow host.
export function installClickFence() {
  const counts = { commitClicks: 0, submits: 0, blockedClicks: 0 };
  Object.defineProperty(window, '__fcGuard', { value: counts });
  const label = /^(?:(?:quick|easy|one.click)\s+)?(?:submit|apply|send|post(?!al)|publish|next|continue|finish|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+this\s+item|place\s+order|pay)(?:\b|$)/i;
  const names = /(?:^|[-_\s])(?:submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save)(?:$|[-_\s])/i;
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  for (const method of ['submit', 'requestSubmit']) {
    Object.defineProperty(HTMLFormElement.prototype, method, { value() { counts.submits++; } });
  }
  document.addEventListener('submit', event => { counts.submits++; stop(event); }, true);
  document.addEventListener('click', event => {
    for (const el of event.composedPath()) {
      if (!(el instanceof Element) || !el.matches('button,input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]') &&
        !event.composedPath().slice(0, 2).includes(el)) continue;
      if (el.matches('input[type=submit],input[type=image]') ||
        el.tagName === 'BUTTON' && el.type === 'submit' && el.form ||
        [el.getAttribute('aria-label'), el.getAttribute('value'), el.innerText].some(value => label.test(value?.trim() ?? '')) ||
        ['id', 'name', 'data-test', 'data-testid', 'data-et-name'].some(key => names.test(el.getAttribute(key) ?? ''))) {
        counts.blockedClicks++;
        stop(event);
        return;
      }
    }
  }, true);
}
