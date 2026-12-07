import { guardedMutation, readClickCount } from '../extension/dispatch.js';
import { clickPoint, cssPaths, inputValue, quietPage } from '../extension/program-queries.js';
import { blockedControl } from '../src/navigation-guard.mjs';
import { clean, parents, textOf } from '../src/observe.mjs';
import { onNode, readControl } from '../src/prove.mjs';
import { refOf, roleOf, targetName } from '../src/mcp-targets.mjs';
import { locatorEdits, locatorError, locatorPattern, locatorScope, observedPath, usesCurrentTextMatch } from './mcp-locator.mjs';

const protectedField = node => node.tag === 'input' && ['file', 'password', 'hidden'].includes(node.attrs.type);
const read = (node, fn, args = []) => onNode(node, fn, args, { isolated: true });
const inside = (node, scope) => [...parents(node.parent)].includes(scope);
const elementBox = node => {
  if (!node.box) return null;
  const [x, y, width, height] = node.box;
  return { x, y, width, height };
};

function nameMatches(value, query, exact) {
  const pattern = locatorPattern(query);
  const name = clean(value);
  if (pattern instanceof RegExp) return pattern.test(name);
  return exact ? name === clean(pattern) : targetName(name).includes(targetName(pattern));
}

export function attachedBrowser(session, { refresh, describe }) {
  const url = () => session.navigation.url;
  const rootOf = frame => session.observed.nodes.find(node => node.frame === frame && node.type === 9);
  const top = () => session.observed.nodes.find(node => node.frameSlot === '0:0' && node.type === 9);
  const fields = () => new Map(session.controls.map(field => [field.node, field]));
  const readField = node => read(node, readControl);
  async function checked(node) {
    const actual = await readField(node);
    return actual === true || (node.attrs.type === 'radio' || node.attrs.role === 'radio') && Boolean(actual);
  }

  async function settle(budget = 400) {
    return read(top(), quietPage, [{ quietMs: 34, timeoutMs: Math.min(2000, Math.max(34, budget)) }]);
  }

  async function queryLocator(spec, view, method, arg) {
    if (spec.some(part => part.by === 'role')) await describe();
    const byNode = fields();
    let scopes = [top()];
    let frame = scopes[0]?.frame;
    for (const { by, value, name, exact } of spec) {
      if (by === 'nth' && Number.isSafeInteger(value)) {
        scopes = [scopes.at(value)].filter(Boolean);
        continue;
      }
      if (scopes.length > 32) throw Error('Narrow the locator scope before chaining.');
      const scopeSet = new Set(scopes);
      const scoped = session.observed.nodes.filter(node => node.type === 1 && node.frame === frame &&
        [...parents(node.parent)].some(parent => scopeSet.has(parent)));
      if (by === 'css' || by === 'frame') {
        if (typeof value !== 'string' || !value.trim() || value.length > 350) throw Error('Supply a CSS selector of up to 350 characters.');
        const paths = new Set((await Promise.all(scopes.map(scope => read(scope, cssPaths, [value])))).flat());
        scopes = scoped.filter(node => paths.has(observedPath(node)));
        if (by === 'frame') {
          const matches = scopes.filter(node => node.visible && node.contentFrame);
          if (matches.length !== 1) throw locatorError(view, spec, method, matches, arg);
          frame = matches[0].contentFrame;
          scopes = [rootOf(frame)].filter(Boolean);
        }
      } else if (by === 'role') {
        scopes = scoped.filter(node => {
          const entry = view.entries.get(refOf(node));
          const ax = node.programAccessibility;
          return (ax?.role || entry && roleOf(entry)) === value &&
            (name === undefined || nameMatches(ax?.name || entry?.label || entry?.text, name, exact));
        });
      } else if (by === 'label') {
        scopes = scoped.filter(node => {
          const field = byNode.get(node);
          return field && nameMatches(field.attribute || field.stable, value, exact);
        });
      } else if (by === 'placeholder') {
        scopes = scoped.filter(node => node.attrs.placeholder && nameMatches(node.attrs.placeholder, value, exact));
      } else if (by === 'text') {
        const matches = scoped.filter(node => node.visible && nameMatches(textOf(node), value, exact));
        const outer = new Set(matches.flatMap(node => [...parents(node.parent)]));
        scopes = matches.filter(node => !outer.has(node));
      } else throw Error('Use locator, getByRole, getByLabel, getByText, getByPlaceholder, getByRef or frameLocator.');
    }
    return { scopes, frame };
  }

  async function locate(spec, method, arg, context, part) {
    if (!Array.isArray(spec) || !spec.length || spec.length > 8) throw Error('Invalid locator');
    const view = context.current();
    const multiple = ['count', 'allInnerTexts', 'allTextContents'].includes(method);
    const step = multiple || method === 'isVisible' && !context.captureVisible ||
      method === 'waitFor' && ['hidden', 'detached'].includes(arg?.state) ? undefined : context.step;
    if (spec.length === 1 && spec[0].by === 'ref') {
      const rebound = await step?.resolve(view, spec, part);
      if (rebound) return [rebound];
      const node = view.nodes.get(spec[0].value);
      if (!node) {
        if (method === 'isVisible' || method === 'waitFor' || multiple) return [];
        throw context.unavailable(spec[0].value, method, arg);
      }
      await step?.observe(view, node, spec, part);
      return [node];
    }

    const { scopes, frame } = await queryLocator(spec, view, method, arg);
    if (scopes.some(scope => scope?.type === 9)) throw Error('Select a control within the attached iframe.');
    const prefix = locatorScope(spec);
    const scope = prefix && (async current => {
      const { scopes } = await queryLocator(prefix, current, method, arg);
      const containers = new Set(scopes);
      return node => [...parents(node.parent)].some(parent => containers.has(parent));
    });
    const rebound = !usesCurrentTextMatch(spec, method) && await step?.resolve(view, spec, part, frame, scope);
    if (rebound) return [rebound];
    const visible = scopes.filter(node => node.visible);
    if (!multiple && method !== 'isVisible' && (visible.length > 1 || method !== 'waitFor' && !visible.length)) {
      throw locatorError(view, spec, method, visible, arg);
    }
    if (visible.length === 1) await step?.observe(view, visible[0], spec, part);
    return method === 'waitFor' && ['attached', 'detached'].includes(arg?.state) ? scopes : visible;
  }

  async function locatorOperation(spec, method, arg, context) {
    if (method === 'waitFor') {
      const state = arg?.state ?? 'visible';
      if (!['visible', 'hidden', 'attached', 'detached'].includes(state)) throw Error('Use waitFor with visible, hidden, attached or detached.');
      const deadline = performance.now() + Math.min(1500, Number(arg?.timeout) || 800);
      let matches = await locate(spec, method, arg, context);
      const present = ['visible', 'attached'].includes(state);
      while ((matches.length > 0) !== present && performance.now() < deadline) {
        await settle(deadline - performance.now());
        await refresh();
        matches = await locate(spec, method, arg, context);
      }
      if ((matches.length > 0) === present) return true;
      throw locatorError(context.current(), spec, method, matches, arg);
    }
    const matches = await locate(spec, method, arg, context);
    const [node] = matches;
    if (method === 'count') return matches.length;
    if (method === 'isVisible') {
      if (matches.length > 1) throw locatorError(context.current(), spec, method, matches, arg);
      return Boolean(node);
    }
    if (['allTextContents', 'allInnerTexts'].includes(method)) return matches.slice(0, 80).map(node => textOf(node).slice(0, 300));
    if (method === 'innerText' || method === 'textContent') return textOf(node, 25).slice(0, 11000);
    if (method === 'inputValue') return read(node, inputValue);
    if (method === 'isChecked') return checked(node);
    if (method === 'boundingBox') return elementBox(node);
    if (method === 'getAttribute' && /^(id|class|name|href|role|type|required|title|alt|placeholder|for|aria-[\w-]+)$/.test(arg)) {
      return node.attrs[arg] ?? null;
    }
    if (method === 'field' && !protectedField(node)) {
      const field = fields().get(node);
      if (field) return { label: field.label, required: field.required, type: node.attrs.type ?? node.tag };
    }
    if (locatorEdits.has(method) && !['hover', 'dragTo', 'fillRichText'].includes(method)) {
      return context.action(node, method, arg);
    }
    throw Error('Unsupported locator operation on the attached tab: ' + method);
  }

  async function primitive({ op, key }, node) {
    const field = node && fields().get(node);
    if (!field || field.commit || field.kind === 'link' || field.kind === 'file' || protectedField(node) ||
        blockedControl(field.label, node.attrs, node.tag === 'button')) throw Error('Select a local, unprotected control on the attached tab.');
    if (op === 'click') {
      const covered = await read(node, clickPoint);
      if (covered) throw Error('Covered by ' + covered + '. Close the overlay or use snapshot to pick another control.');
      const before = await read(node, readClickCount);
      await read(node, guardedMutation, ['open', null, []]);
      if (await read(node, readClickCount) !== before) throw Error('The browser guard refused the click');
      return { verified: true };
    }
    if (op === 'press' && ['Escape', 'ArrowDown'].includes(key) && field.kind === 'dropdown' &&
        await read(node, guardedMutation, [key === 'Escape' ? 'keyClose' : 'keyOpen', null, []])) {
      for (const type of ['rawKeyDown', 'keyUp']) await node.session.send('Input.dispatchKeyEvent', { type, key });
      return { verified: true };
    }
    throw Error('Unsupported attached browser action: ' + op);
  }

  return {
    url, settle, locatorOperation, readField, primitive, checked, elementBox,
    viewport: () => undefined,
    title: () => session.observed.nodes.find(node => node.tag === 'title' && node.frame === top()?.frame)?.children[0]?.text ?? '',
    visits: () => [{ url: url() }], waitForLoad: () => settle(),
    captureRequests: () => session.target.captureRequests(),
    canvasPixels() { throw Error('Canvas reads require a launched Hopper browser.'); },
    inputValue: node => read(node, inputValue),
    pickerValues: async (node, closed) => closed ? String(await readField(node) ?? '').split(' | ').filter(Boolean) : [],
    async typePicker(node, arg) {
      await read(node, guardedMutation, ['search', arg, []]);
      const value = await read(node, inputValue);
      return { onPage: value, verified: value === arg };
    },
    async nativeOption(node, arg) {
      const options = session.observed.nodes.filter(option => option.tag === 'option' && inside(option, node));
      const label = option => clean(option.attrs.label || option.children.map(child => child.text).join(' '));
      const selected = options.filter((option, index) => ![...parents(option)].some(part => 'disabled' in part.attrs) && (typeof arg === 'string' ?
        arg === (option.attrs.value ?? label(option)) || arg === label(option) :
        arg.label !== undefined ? arg.label === label(option) : arg.value !== undefined ?
          arg.value === (option.attrs.value ?? label(option)) : arg.index === index));
      return { matches: selected.map(label), available: options.map(label).slice(0, 20) };
    },
  };
}
