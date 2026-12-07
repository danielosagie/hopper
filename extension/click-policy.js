import { installFixtureAction } from './fixture-policy.js';

export const commitWords = /\b(?:commit|submit|apply|send|post|publish|next|continue|finish|done|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+(?:this\s+item|it)|place\s+order|pay|purchase|delete|remove|discard|withdraw)\b|^buy\b/i;
export const commitAttrs = /(?:^|[-_\s])(?:commit|submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save|delete|remove|discard|withdraw|list[-_\s]+it|done|finish|place[-_\s]+order|pay|purchase|buy)(?:$|[-_\s])/i;
export const codeAdjustment = /^apply\s+(?:code|(?:coupon|discount|promo|voucher)(?:\s+code)?)$/i;
export const codeAdjustmentAttribute = /^apply(?:[-_\s]*(?:code|(?:coupon|discount|promo|voucher)(?:[-_\s]*code)?))?$/i;
export const challengeSelector = '[data-sitekey],#challenge-stage,#challenge-form,.g-recaptcha,.h-captcha,.cf-turnstile,[id^="cf-chl-"],[id^="recaptcha"],[class*="recaptcha"],[class*="hcaptcha"]';

// Used in the first page listener and again with native DOM APIs in the isolated world.
export function describeClick(el, matches = Element.prototype.matches, attribute = Element.prototype.getAttribute,
    css = window.getComputedStyle.bind(window), canvasAncestor = false, ancestor = false) {
  const attr = name => attribute.call(el, name);
  const selector = 'button,input[type=button],input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]';
  const submit = matches.call(el, 'input[type=submit],input[type=image],button[type=submit]') ||
    el.tagName === 'BUTTON' && el.type === 'submit' && Boolean(el.form);
  const clickable = matches.call(el, selector);
  // A focusable tab panel can contain the whole form, including its submit
  // label. Preserve the panel's own labels without treating its contents as
  // labels for each descendant click.
  const tabPanel = matches.call(el, '[role=tabpanel]:not([onclick])') && !submit;
  const root = el.getRootNode();
  // A canvas click uses direct text and explicit labels on focusable editor containers.
  const ownCanvasText = canvasAncestor && matches.call(el, 'div[tabindex]:not([role],[onclick]),div[tabindex][role=application]:not([onclick])') &&
    !el.closest('form');
  // A focus container can wrap unrelated controls, including a commit button.
  const focusContainer = ancestor && matches.call(el, '[tabindex]:not([onclick],button,a,input,select,textarea,summary,label)') &&
    /^(?:|none|presentation|main|region|form|application|dialog|alertdialog)$/.test(attr('role') ?? '');
  const container = tabPanel || focusContainer && !ownCanvasText;
  const text = ownCanvasText ? Array.from(el.childNodes).filter(node => node.nodeType === 3).map(node => node.textContent).join(' ') : el.innerText;
  const labels = [attr('aria-label'), attr('value'), attr('title'), container ? undefined : text?.trim(),
    ...(attr('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map(id => root.getElementById(id)?.textContent?.trim()),
    ...(clickable && !container && !ownCanvasText ? Array.from(el.querySelectorAll('img[alt],svg title'), part => part.getAttribute('alt') ?? part.textContent) : []),
    ...(clickable ? ['::before', '::after'].map(pseudo => css(el, pseudo).content)
      .filter(text => text && text !== 'none' && text !== 'normal').map(text => text.replace(/^["']|["']$/g, '')) : []),
  ].filter(text => text?.trim() && /[\p{L}\p{N}]/u.test(text));
  // An owned text option can describe an acknowledgement without being a commit control.
  const option = matches.call(el, 'div.select__option[role=option]:not([onclick],[href],[formaction],[formtarget])');
  const list = option && el.closest('[role=listbox][id]');
  if (list && Array.from(root.querySelectorAll('input.select__input[role=combobox][aria-expanded=true]'))
    .some(input => attribute.call(input, 'aria-controls') === list.id)) {
    for (let i = 0; i < labels.length; i++) {
      labels[i] = labels[i].replace(/\backnowledge\/confirm receipt of this policy\b/gi, '');
    }
  }

  const iconOnly = clickable && !/[\p{L}\p{N}]/u.test(el.innerText ?? '') && Boolean(el.querySelector('svg,img'));
  let ambiguous = false;
  if (clickable && !container && (!labels.length || iconOnly) && !matches.call(el, '[role=option],[role=combobox],[role=checkbox],[role=radio],[role=switch],input:not([type=button],[type=image],[type=submit])')) {
    const form = el.form ?? el.closest('form') ?? el.parentElement?.previousElementSibling?.closest('form') ??
      (el.previousElementSibling?.tagName === 'FORM' ? el.previousElementSibling : undefined);
    if (form) {
      const fields = form.querySelectorAll('input:not([type=hidden],[type=button],[type=submit],[type=image]),select,textarea,[contenteditable=true],[role=combobox]');
      ambiguous = fields.length > 0 && !Array.from(fields).some(field =>
        field.getClientRects().length && Boolean(el.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING));
    }
  }
  return { tag: el.localName, id: attr('id'), submit, ambiguous, labels,
    button: el.localName === 'button' || matches.call(el, 'input[type=button]'),
    attrs: ['id', 'name', 'data-test', 'data-testid', 'data-et-name'].map(attr).filter(Boolean) };
}

// Runs before site scripts. Rechecks the actual element path, including a shadow host.
export const clickOptions = { labelPattern: commitWords.source, attrPattern: commitAttrs.source };
export const continuationLabel = /^(?:next(?: step)?|continue(?: to (?:the )?(?:next step|review))?|review(?: (?:answers|details|application|order))?)\s*[»→]?$/i;
export const clickFenceSource = (options, postingInstaller) =>
  '(' + installClickFence + ')(' + JSON.stringify(options ?? clickOptions) + ', ' + describeClick +
  (options?.fixtureKey ? ', ' + installFixtureAction : postingInstaller ? ', undefined, ' + postingInstaller : '') + ');';
export function installClickFence({ continuationKey, plainSteps, fixtureKey, postingKey, labelPattern, attrPattern, adjustment, adjustmentAttribute }, describe, installFixture, installPosting) {
  const bind = method => Function.prototype.call.bind(method);
  const some = bind(Array.prototype.some);
  const push = bind(Array.prototype.push);
  const test = bind(RegExp.prototype.test);
  const counts = { submits: 0, blockedClicks: 0, continuations: 0 };
  const clicks = [];
  const label = new RegExp(labelPattern, 'i');
  const names = new RegExp(attrPattern, 'i');
  const applyCode = adjustment && new RegExp(adjustment, 'i');
  const applyCodeAttribute = adjustmentAttribute && new RegExp(adjustmentAttribute, 'i');
  const commitTarget = target => {
    const local = applyCode && target.button &&
      some(target.labels, value => test(applyCode, value));
    return target.submit || target.ambiguous ||
      some(target.labels, value => test(label, value) && !(local && test(applyCode, value))) ||
      some(target.attrs, value => test(names, value) && !(local && test(applyCodeAttribute, value)));
  };
  Object.defineProperty(window, '__fcGuard', { get: () => {
    let commitClicks = 0;
    for (let i = 0; i < clicks.length; i++) {
      const click = clicks[i];
      if (!click.continuation && !click.approved && some(click.targets, commitTarget)) commitClicks++;
    }
    return { ...counts, clicks: copy(clicks), commitClicks };
  } });
  Object.defineProperty(window, '__fcBlockedClicks', { get: () => counts.blockedClicks });
  const next = /^(?:next|continue)$/i;
  let continuation;
  let stepEvent;
  const nativeClick = bind(HTMLElement.prototype.click);
  const plainLabel = plainSteps && new RegExp(plainSteps, 'i');
  if (continuationKey && plainSteps) Object.defineProperty(window, '__fcAdvance', { value(key, button) {
    if (key !== continuationKey || !button?.isConnected || !match(button, 'button,input[type=button],input[type=submit],[role=button]') ||
        match(button, ':disabled,[aria-disabled=true],a,[data-fc-continue]') || !button.getClientRects().length ||
        ['formaction', 'formmethod', 'formtarget', 'formenctype'].some(name => attribute.call(button, name) !== null)) return false;
    const target = describe(button, matches, attribute, css);
    if (target.ambiguous || !target.labels.length || some(target.labels, value => !test(plainLabel, value.trim())) ||
        some(target.attrs, value => {
          const remaining = value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\b(?:next|continue)\b|(?:^|(?<=[_-]))(?:next|continue)(?=[_-]|$)/gi, ' ');
          return test(label, remaining) || test(names, remaining) || /\b(?:buy|purchase|checkout)\b/i.test(remaining);
        })) return false;
    const click = counts.continuations;
    const submits = counts.submits;
    const nativePost = target.submit && button.form?.method === 'post';
    stepEvent = undefined;
    continuation = button;
    try { nativeClick(button); }
    finally { continuation = undefined; }
    if (nativePost && stepEvent && !stepEvent.defaultPrevented && counts.submits === submits) counts.submits++;
    stepEvent = undefined;
    return counts.continuations === click + 1;
  } });
  if (continuationKey) Object.defineProperty(window, '__fcContinue', { value(key, button, from, to) {
    const attrs = ['id', 'name', 'aria-label', 'title', 'value', 'data-test', 'data-testid', 'data-et-name'];
    if (key !== continuationKey || !from?.isConnected || !to?.isConnected || !from.hasAttribute('data-fc-step') ||
        !to.hasAttribute('data-fc-step') || !to.hidden || !from.contains(button) || from === to ||
        !button?.matches('button[type="button"][data-fc-continue]:enabled') || !button.getClientRects().length ||
        button.getAttribute('data-fc-continue') !== to.id ||
        !next.test(button.innerText.trim()) || attrs.some(name => {
          const value = button.getAttribute(name) ?? '';
          return !next.test(value) && (label.test(value) || names.test(value) || /\b(?:purchase|buy|order)\b/i.test(value));
        }) ||
        ['aria-label', 'title', 'value'].some(name => button.hasAttribute(name) && !next.test(button.getAttribute(name).trim())) ||
        ['formaction', 'formmethod', 'formtarget', 'formenctype'].some(name => button.hasAttribute(name))) return false;
    continuation = button;
    const click = counts.continuations;
    try { HTMLElement.prototype.click.call(button); }
    finally { continuation = undefined; }
    return counts.continuations === click + 1;
  } });
  const preventDefault = bind(Event.prototype.preventDefault);
  const stopImmediate = bind(Event.prototype.stopImmediatePropagation);
  const stop = event => { preventDefault(event); stopImmediate(event); };
  const guardedAction = fixtureKey ? installFixture(fixtureKey, stop, counts) : postingKey && installPosting(postingKey, stop, counts);
  for (const method of ['submit', 'requestSubmit']) {
    Object.defineProperty(HTMLFormElement.prototype, method, { value() { counts.submits++; } });
  }
  window.addEventListener('submit', event => {
    if (guardedAction?.submit(event)) return;
    counts.submits++;
    stop(event);
  }, true);
  const copy = window.structuredClone.bind(window);
  const path = bind(Event.prototype.composedPath);
  const matches = Element.prototype.matches;
  const match = bind(matches);
  const attribute = Element.prototype.getAttribute;
  const css = window.getComputedStyle.bind(window);
  window.addEventListener('click', event => {
    const elements = path(event);
    const click = { targets: [], continuation: false };
    push(clicks, click);
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (!(el instanceof Element) || !match(el, 'button,input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]') &&
        el !== elements[0]) continue;
      let target;
      try { target = describe(el, matches, attribute, css, i > 0 && elements[0]?.localName === 'canvas', i > 0); }
      catch { target = { ambiguous: true, labels: [], attrs: [] }; }
      if (applyCode && i === 0 && !match(el, 'button,input,a,[role=button],[tabindex],[onclick]') &&
          !some(target.labels, value => !test(applyCode, value)) &&
          some(elements, candidate => candidate instanceof Element && match(candidate, 'button'))) {
        target.labels = [];
      }
      push(click.targets, target);
      const admitted = guardedAction?.allowClick(el, event);
      if (admitted) {
        click[admitted] = true;
        continue;
      }
      if (el === continuation && el === event.target) {
        click.continuation = true;
        if (plainLabel) stepEvent = event;
        counts.continuations++;
        continuation = undefined;
        continue;
      }
      if (commitTarget(target)) {
        click.continuation = false;
        if (click.approved) click.approved = false;
        counts.blockedClicks++;
        stop(event);
        return;
      }
    }
  }, true);
}
