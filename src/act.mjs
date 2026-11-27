import { basename, resolve as pathResolve } from 'node:path';
import { locator, resolve } from './locators.mjs';
import { matches, onNode, variants } from './prove.mjs';
import { clean } from './observe.mjs';

const actions = new Set(['fill', 'choose', 'check', 'upload', 'click', 'open']);
const word = value => clean(value).toLowerCase().replace(/[’]/g, "'");
const clickPattern = /^(?:(?:quick|easy|one.click)\s+)?(?:submit|apply|send|post(?!al)|publish|next|continue|finish|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+this\s+item|place\s+order|pay)(?:\b|$)/i;
const attrPattern = /(?:^|[-_\s])(?:submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save)(?:$|[-_\s])/i;

function mutate(command, value, labels, guard) {
  const el = this;
  const attrs = ['id', 'name', 'data-test', 'data-testid', 'data-et-name'];
  const control = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/;
  const forbidden = node => {
    if (node.matches('input[type=submit],input[type=image]') ||
      node.tagName === 'BUTTON' && node.type === 'submit' && node.form) return true;
    if (node !== el && !control.test(node.tagName) && !node.matches('[role=button],[onclick],[tabindex]')) return false;
    if (node.matches('a[href]:not([href="#"])') && ['click', 'open', 'choose', 'check'].includes(command)) return true;
    const clickable = !node.matches('textarea,select,input:not([type=button]):not([type=reset]):not([type=image]):not([type=submit])');
    return clickable && ([node.getAttribute('aria-label'), node.getAttribute('value'), node.innerText]
      .some(label => new RegExp(guard[0], 'i').test(label?.trim() ?? '')) ||
      attrs.some(name => new RegExp(guard[1], 'i').test(node.getAttribute(name) ?? '')));
  };
  if (!el.isConnected || el.disabled || el.closest('[inert],[aria-disabled=true]')) throw Error('Control is unavailable');
  for (let node = el; node; node = node.parentElement ?? node.getRootNode().host) {
    if (forbidden(node)) throw Error('Commit or navigation refused at dispatch');
  }
  if (command === 'validateUpload') {
    if (el.type !== 'file') throw Error('Target is not a file input');
    return;
  }
  const events = () => {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
  const before = window.__fcGuard?.blockedClicks;
  if (command === 'fill') {
    if (el.readOnly || el.type === 'file' || el.type === 'password') throw Error('Field cannot accept text');
    el.focus();
    if (el.isContentEditable) el.textContent = value;
    else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      if (!el.matches('input,textarea')) throw Error('Unsupported text control');
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    }
    events();
  } else if (command === 'choose' && el.tagName === 'SELECT') {
    const normalized = text => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const candidate = [...el.options].filter(option => !option.disabled &&
      (labels.some(label => normalized(label) === normalized(option.textContent)) ||
        labels.some(label => normalized(label) === normalized(option.value))));
    if (candidate.length !== 1) throw Error('Native option is missing or ambiguous');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, candidate[0].value);
    events();
  } else if (command === 'check') {
    const selected = el.checked ?? (el.getAttribute('aria-checked') === 'true');
    if (selected !== value) el.click();
  } else {
    if (command === 'open' && el.matches('input')) el.focus();
    el.click();
  }
  if (window.__fcGuard?.blockedClicks !== before) throw Error('Click refused by capture guard');
}

function optionMatches(entry, option, key, value) {
  if ([option.label, option.own].some(label => matches(key, value, label, entry.family))) return true;
  if (key === 'category') return word(option.label).replace(/ shipping available$/, '') === word(value);
  if (key === 'condition' && entry.id === 'offline-poshmark') return word(option.label).startsWith(word(value.replace(/^Used - /, '')) + ' ');
  if (key === 'date') {
    const [year, month, day] = String(value).split('-').map(Number);
    const actual = new Date(option.label);
    if (!Number.isNaN(+actual) && /[a-z]{3}/i.test(option.label)) {
      return actual.getFullYear() === year && actual.getMonth() === month - 1 && actual.getDate() === day;
    }
    return Number(option.label) === day &&
      String(option.node.attrs['data-year']) === String(year) && String(option.node.attrs['data-month']) === String(month - 1) ||
      Number(option.label) === day && String(option.node.parent?.attrs['data-year']) === String(year) &&
        String(option.node.parent?.attrs['data-month']) === String(month - 1);
  }
  if (['authorized', 'sponsor', 'relocate'].includes(key)) return word(option.label).startsWith(word(value) + ',');
  return false;
}

export class Actor {
  constructor(entry, data) {
    this.entry = entry;
    this.data = data;
    this.steps = [];
    this.opened = null;
  }

  async act(action, controls) {
    if (!action || typeof action !== 'object' || !actions.has(action.a)) throw Error('Unknown action');
    const control = controls.find(candidate => candidate.id === action.id);
    if (!control) throw Error('Unknown or stale control ID');
    if (control.commit || control.kind === 'link') throw Error('Commit or navigation refused');
    const value = this.data[action.key];
    if (!['open', 'click'].includes(action.a) && (!Object.hasOwn(this.data, action.key) || value == null)) throw Error('Unknown data key');
    const node = control.backing ?? control.node;
    const labels = variants(action.key, value);
    const call = (target, operation) => onNode(target, mutate, [operation, value, labels, [clickPattern.source, attrPattern.source]]);
    if (action.a === 'upload') {
      if (control.kind !== 'file' || !['photo', 'resume'].includes(action.key) || basename(value) !== value) throw Error('Invalid upload');
      await call(node, 'validateUpload');
      await node.session.send('DOM.setFileInputFiles', { backendNodeId: node.backend, files: [pathResolve('fixtures', value)] });
    } else if (action.a === 'fill') {
      if (!['text', 'dropdown'].includes(control.kind) || typeof value !== 'string') throw Error('Invalid fill target or value');
      await call(node, 'fill');
    } else if (action.a === 'check') {
      if (control.kind !== 'toggle' || typeof value !== 'boolean') throw Error('Invalid check');
      await call(node, 'check');
    } else if (action.a === 'open') {
      if (!['dropdown', 'text'].includes(control.kind) || !control.visible) throw Error('Invalid opener');
      if (control.node.tag === 'select' || control.expanded) return;
      this.opened = { id: control.id, before: new Set(controls.filter(c => c.popup).map(c => c.key)) };
      await call(control.node, 'open');
    } else if (action.a === 'choose') {
      if (node.tag === 'select' && control.kind === 'dropdown') {
        await call(node, 'choose');
      } else if (control.kind === 'choice' && optionMatches(this.entry, control, action.key, value)) {
        await call(node, 'choose');
      } else {
        if (!this.opened || this.opened.id !== control.id) throw Error('Open the target dropdown first');
        const options = controls.filter(c => c.popup && !this.opened.before.has(c.key) &&
          !c.commit && c.kind === 'option' && optionMatches(this.entry, c, action.key, value));
        if (options.length !== 1) throw Error('Popup option is missing or ambiguous');
        await call(options[0].node, 'choose');
        this.opened = null;
      }
    } else {
      if (control.kind !== 'button' || control.popup && !control.visible) throw Error('Invalid click target');
      await call(node, 'click');
    }
    this.steps.push({ action: action.a, selector: locator(control), key: action.key });
  }
}

export function replayAction(step, controls) {
  const control = resolve(step.selector, controls);
  if (!control) throw Error('Replay locator is missing or ambiguous');
  return { a: step.action, id: control.id, key: step.key };
}
