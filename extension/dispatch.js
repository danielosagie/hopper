import { challengeSelector, commitAttrs, commitWords, describeClick } from './click-policy.js';
import { attachFile, maxUploadBytes, uploadMime } from './file-policy.js';

function validateDispatch(command, value, guard, challengeSelector, describe, mimeOf) {
  const el = this;
  const attrs = ['id', 'name', 'data-test', 'data-testid', 'data-et-name'];
  const control = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/;
  const commitText = new RegExp(guard[0], 'i');
  const commitAttribute = new RegExp(guard[1], 'i');
  const nonClick = ['fill', 'search', 'date', 'validateUpload'].includes(command) ||
    command === 'choose' && el.tagName === 'SELECT';
  const forbidden = node => {
    if (node.matches('input[type=submit],input[type=image]') ||
      node.tagName === 'BUTTON' && node.type === 'submit' && node.form) return true;
    if (node !== el && !control.test(node.tagName) &&
      !node.matches(nonClick ? '[role=button],[onclick]' : '[role=button],[onclick],[tabindex]')) return false;
    if (node.matches('a[href]:not([href="#"])') && ['open', 'mouseOpen', 'mouseChoose', 'keyOpen', 'choose', 'check', 'hitOption'].includes(command)) return true;
    const clickable = !node.matches('textarea,select,input:not([type=button],[type=reset],[type=image],[type=submit],[type=checkbox],[type=radio])');
    if (!clickable) return false;
    const target = describe(node, undefined, undefined, undefined, false, node !== el);
    return target.ambiguous || target.labels.some(label => commitText.test(label)) ||
      attrs.some(name => commitAttribute.test(node.getAttribute(name) ?? ''));
  };
  if (/recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile/i.test(location.href) || el.closest(challengeSelector)) {
    throw Error('Verification control refused');
  }
  if (!el.isConnected || el.disabled || el.closest('[inert],[aria-disabled=true]')) throw Error('Control is unavailable');
  for (let node = el; node; node = node.parentElement ?? node.getRootNode().host) {
    if (forbidden(node)) throw Error('Commit or navigation refused at dispatch');
  }
  if (command === 'validateUpload') {
    if (el.type !== 'file') throw Error('Target is not a file input');
    const accepted = el.accept.toLowerCase().split(',').map(type => type.trim()).filter(Boolean);
    const name = value.toLowerCase();
    const mime = mimeOf(name);
    if (accepted.length && !accepted.some(type => type.startsWith('.') ? name.endsWith(type) :
      type === mime || type.endsWith('/*') && mime.startsWith(type.slice(0, -1)))) {
      throw Error('File type is outside the input accept list');
    }
  }
}

export function mutate(command, value, labels) {
  const el = this;
  const events = () => {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
  if (command === 'date') {
    if (el._flatpickr) el._flatpickr.setDate(value, true, 'Y-m-d');
    else if (el.classList.contains('hasDatepicker') && window.jQuery?.fn.datepicker) {
      const [year, month, day] = value.split('-').map(Number);
      window.jQuery(el).datepicker('setDate', new Date(year, month - 1, day));
      events();
    } else if (el.type === 'date') {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
      events();
    } else throw Error('Date control is unknown');
  } else if (command === 'fill' || command === 'search') {
    if (el.readOnly || el.type === 'file' || el.type === 'password' || command === 'search' && el.type !== 'search' && el.type !== 'text') throw Error('Field cannot accept text');
    el.focus();
    if (el.isContentEditable) el.textContent = value;
    else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      if (!el.matches('input,textarea')) throw Error('Unsupported text control');
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    }
    if (command === 'search') {
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      if (el.id === 'location-input' && el.classList.contains('location-input')) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: value.at(-1), bubbles: true, composed: true }));
      }
    }
    else events();
  } else if (command === 'choose' && el.tagName === 'SELECT') {
    const normalized = text => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const candidate = [...el.options].filter(option => !option.disabled &&
      !option.closest('optgroup[disabled]') && labels.some(label => normalized(label) === normalized(option.label)));
    if (candidate.length !== 1) throw Error('Native option is missing or ambiguous');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, candidate[0].value);
    events();
  } else if (command === 'check') {
    const selected = el.checked ?? (el.getAttribute('aria-checked') === 'true');
    if (selected !== value) el.click();
  } else if (command === 'keyOpen' || command === 'keyClose') {
    if (!el.matches('[role=combobox]')) throw Error('Keyboard opener is not a combobox');
    el.focus();
    if (el.getRootNode().activeElement !== el) throw Error('Combobox focus could not be verified');
    return window === window.top;
  } else if (command === 'hitOption') {
    if (window !== window.top || !el.matches('[role=option],[role^=menuitem],.select__option,.dropdown-location')) return;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rect = el.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const hit = el.getRootNode().elementFromPoint(x, y);
    if (hit && (hit === el || el.contains(hit)) && !hit.closest('a[href]:not([href="#"]),button,input,select,textarea,[role=button]')) return { x, y };
  } else if (command === 'mouseOpen' || command === 'mouseChoose') {
    const event = new MouseEvent(command === 'mouseOpen' ? 'mousedown' : 'mouseup',
      { bubbles: true, cancelable: true, button: 0, buttons: command === 'mouseOpen' ? 1 : 0, view: window });
    Object.defineProperty(event, 'which', { value: 1 });
    el.dispatchEvent(event);
  } else {
    if (command === 'open' && el.matches('input')) el.focus();
    el.click();
  }
}

export const validateMutation = 'function(command, value) { (' + validateDispatch +
  ').call(this, command, value, ' + JSON.stringify([commitWords.source, commitAttrs.source]) + ', ' + JSON.stringify(challengeSelector) + ', ' + describeClick + ', ' + uploadMime + '); }';
export const guardedMutation = `function(command, value, labels) {
  (${validateMutation}).call(this, command, value);
  return (${mutate.toString()}).call(this, command, value, labels);
}`;
export const guardedAttachment = `function(name, encoded) {
  (${validateMutation}).call(this, 'validateUpload', name);
  return (${attachFile}).call(this, name, (${uploadMime})(name), encoded, ${maxUploadBytes});
}`;
export const guardedFill = `async function(command, value, labels) {
  (${guardedMutation}).call(this, command, value, labels);
  await Promise.resolve();
  return (${readControl.toString()}).call(this);
}`;

export function readClickCount() { return window.__fcBlockedClicks; }

export function waitForOptions(milliseconds, hadOptions, priorText) {
  const el = this;
  const root = el.getRootNode();
  const leverLocation = el.matches('input#location-input.location-input');
  const selector = leverLocation ? '.dropdown-location' :
    '[role=option],.select__option,.select2-results__option--selectable,[data-option-index],.ashby-application-form-input-autocomplete-popup-result';
  const changed = () => {
    const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')].filter(Boolean).join(' ').split(/\s+/);
    const popup = ids.map(id => root.getElementById(id)).find(Boolean) ?? root;
    const options = [...popup.querySelectorAll(selector)].filter(node =>
      node.getClientRects().length && node.checkVisibility({visibilityProperty: true}));
    if (!options.length) return hadOptions && popup !== root && /\bNo options\b/i.test(popup.textContent);
    return !hadOptions || options.map(node => node.innerText).join('|') !== priorText;
  };
  return new Promise(resolve => {
    const observer = new MutationObserver(() => { if (changed()) finish(); });
    const timer = setTimeout(finish, milliseconds);
    function finish() { observer.disconnect(); clearTimeout(timer); resolve(); }
    observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'hidden', 'aria-controls', 'aria-expanded'] });
    if (changed()) finish();
  });
}

export function readControl() {
  const el = this;
  if (!el.isConnected) return null;
  if (el.type === 'file') return [...el.files].map(file => file.name);
  if (el.matches('input#location-input.location-input')) {
    return el.getRootNode().getElementById('selected-location')?.value ? el.value : null;
  }
  if (el.type === 'checkbox' || el.getAttribute('role') === 'checkbox' || el.getAttribute('role') === 'switch') {
    return el.checked ?? el.getAttribute('aria-checked') === 'true';
  }
  if (el.tagName === 'SELECT') return [...el.selectedOptions].map(option => option.label.trim()).join(' | ');
  if (el.type === 'radio' || el.getAttribute('role') === 'radio') {
    if (!(el.checked ?? el.getAttribute('aria-checked') === 'true')) return null;
    return [...(el.labels ?? [])].map(label => label.innerText).join(' ').trim() ||
      el.getAttribute('aria-label') || (el.parentElement.innerText.length < 60 ? el.parentElement.innerText.trim() : '') ||
      el.getAttribute('value') || el.innerText;
  }
  const select = el.closest('[class*="__control"]') ?? el.querySelector('[class*="__control"]');
  if (select && (el.matches('[role=combobox]') || el.querySelector('[role=combobox]'))) {
    if (el.id === 'country' && /^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/.test(location.hostname) &&
        select.querySelector('.select__single-value .iti__flag.iti__us') &&
        select.querySelector('.select__single-value').innerText.trim() === '+1') return 'United States +1';
    return [...select.querySelectorAll('[class*="__single-value"],[class*="__multi-value__label"]')]
      .map(value => value.innerText.trim()).join(' | ');
  }
  if (el.matches('button[role=combobox][id^=country-select-input-]')) {
    const country = /^Select country calling code:\s*(.+)$/i.exec(el.getAttribute('aria-label') ?? '')?.[1];
    if (country) return country;
  }
  if (el.matches('input[role=combobox]') && el.parentElement?.querySelectorAll('[role=combobox]').length === 1) {
    const selected = [...el.parentElement.querySelectorAll('button[aria-label]')].flatMap(button => {
      const label = /^Remove\s+(.+)$/i.exec(button.getAttribute('aria-label'))?.[1].trim();
      if (!label || !button.getClientRects().length || !button.checkVisibility({ visibilityProperty: true }) ||
          button.closest('[role=listbox],[role=menu]')) return [];
      const text = [...button.parentElement.childNodes].filter(node => node !== button)
        .map(node => node.nodeType === 1 ? node.innerText : node.textContent).join(' ').replace(/\s+/g, ' ').trim();
      return text === label ? [text] : [];
    });
    if (selected.length) return selected.join(' | ');
  }
  if (typeof el.value === 'string') return el.value;
  if (el.isContentEditable) return el.innerText;
  const child = [...el.children].map(node => node.innerText?.trim()).filter(Boolean);
  return child.join(' ') || el.innerText?.trim() || el.getAttribute('aria-valuetext');
}
