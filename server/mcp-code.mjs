import { readOnlyElement } from './mcp-read.mjs';

const locatorMethods = ['click', 'hover', 'count', 'innerText', 'textContent', 'allTextContents', 'allInnerTexts',
  'getAttribute', 'field', 'inputValue', 'isVisible', 'isChecked', 'boundingBox', 'waitFor', 'fill', 'selectOption',
  'check', 'uncheck', 'press', 'setInputFiles', 'dragTo', 'fillRichText'];
const locatorBuilders = ['locator', 'frameLocator', 'getByRole', 'getByLabel', 'getByText', 'getByPlaceholder', 'getByRef', 'getByTestId'];
const pageMethods = ['act', 'click', 'fill', 'selectOption', 'check', 'uncheck', 'press', 'hover', 'setInputFiles',
  'goto', 'goBack', 'goForward', 'url', 'viewportSize',
  'title', 'evaluate', 'waitForSelector', 'waitForURL', 'waitForLoadState', 'waitForTimeout', 'keyboard.press/type/insertText', 'mouse.click/move/wheel'];
export const locatorAssertions = {
  toBeVisible: 'isVisible', toBeHidden: 'isVisible', toBeChecked: 'isChecked', toHaveCount: 'count',
  toHaveText: 'innerText', toContainText: 'innerText', toHaveValue: 'inputValue', toHaveAttribute: 'getAttribute',
};

export function codeError(message) {
  if (message.startsWith('Unsupported ')) return message;
  if (!/not a function|is not defined|unsupported locator operation|unknown script browser call/i.test(message)) return message;
  return message + '. Use page.' + [...locatorBuilders, ...pageMethods].join('/') +
    '. Locator methods: ' + [...locatorMethods, 'first', 'nth', 'all', 'filter', 'evaluate', 'evaluateAll'].join('/') + '.';
}

const setup = execute => `
const { page, hopper, input: programInput } = (() => {
  const send = __hopper;
  const encode = JSON.stringify;
  const decode = JSON.parse;
  const specs = new WeakMap();
  const alternative = { evaluateAll: ['allInnerTexts', 'allTextContents', 'count'],
    getByTestId: ['locator'], select: ['selectOption'] };
  const surface = (name, methods) => new Proxy(Object.freeze(methods), {
    get(target, key) {
      if (key in target || typeof key !== 'string' || key === 'then' || key === 'toJSON') return target[key];
      return () => {
        const distance = (a, b) => {
          let row = Array.from({length: b.length + 1}, (_, i) => i);
          for (let i = 0; i < a.length; i++) {
            let next = [i + 1];
            for (let j = 0; j < b.length; j++) {
              next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(a[i] !== b[j])));
            }
            row = next;
          }
          return row[b.length];
        };
        const word = key.slice(0, 80);
        const closest = [...new Set([...(alternative[word] ?? []),
          ...Object.keys(target).sort((a, b) => distance(a, word) - distance(b, word))])]
          .filter(method => typeof target[method] === 'function').slice(0, 4);
        throw Error('Unsupported ' + name + '.' + word + '() is not a function. Try ' +
          closest.map(method => name + '.' + method + '()').join(', ') + '.');
      };
    },
  });
  let state = decode(__hopperState);
  let reading = false;
  const inputs = ${execute ? 'decode(__hopperInputs)' : '{}'};
  const has = Object.hasOwn;
  const input = name => {
    if (typeof name !== 'string') throw Error('Missing program input: ' + String(name));
    if (state.pageInputs && has(state.pageInputs, name)) return state.pageInputs[name];
    if (has(inputs, name)) return inputs[name];
    throw Error('Missing program input: ' + name);
  };
  const call = async (...args) => {
    if (reading) throw Error('Call browser actions outside the read-only evaluate callback.');
    const reply = decode(await send(encode(args)));
    state = reply.state;
    return reply.value;
  };
  const pattern = value => value instanceof RegExp ? { contains: value.source, flags: value.flags } : value;
  const projected = (${readOnlyElement});
  const inspect = async (callback, arg, spec, multiple = false) => {
    if (typeof callback !== 'function') throw Error('Pass a function to evaluate.');
    const data = spec ? await call('locator', spec, multiple ? 'evaluateAll' : 'evaluate') : await call('document');
    const elements = (spec ? data : data.elements).map(projected);
    reading = true;
    try {
      if (spec) return await callback(multiple ? Object.freeze(elements) : elements[0], arg);
      const root = elements[0];
      const document = Object.freeze({ title: data.title, documentElement: root,
        body: root?.querySelector('body') ?? null,
        querySelector: selector => root?.querySelector(selector) ?? null,
        querySelectorAll: selector => root?.querySelectorAll(selector) ?? [],
        getElementById: id => root?.querySelectorAll('*').find(element => element.id === id) ?? null });
      Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: Object.freeze({ document,
        location: Object.freeze({ href: state.url }) }), configurable: true });
      return await callback(arg);
    } finally {
      reading = false;
      if (!spec) { delete globalThis.document; delete globalThis.window; }
    }
  };
  const locator = (spec = []) => {
    const result = surface('locator', {
      locator: value => locator([...spec, { by: 'css', value }]),
      frameLocator: value => locator([...spec, { by: 'frame', value }]),
      getByRole: (value, options) => locator([...spec, { by: 'role', value, name: pattern(options?.name), exact: options?.exact }]),
      getByLabel: (value, options) => locator([...spec, { by: 'label', value: pattern(value), exact: options?.exact }]),
      getByText: (value, options) => locator([...spec, { by: 'text', value: pattern(value), exact: options?.exact }]),
      getByPlaceholder: (value, options) => locator([...spec, { by: 'placeholder', value: pattern(value), exact: options?.exact }]),
      getByRef: value => locator([...spec, { by: 'ref', value }]),
      getByTestId: value => typeof value === 'string' ? locator([...spec, { by: 'css', value: '[data-testid=' + encode(value) + ']' }]) :
        locator([...spec, { by: 'testId', value: pattern(value) }]),
      first: () => locator([...spec, { by: 'nth', value: 0 }]),
      last: () => locator([...spec, { by: 'nth', value: -1 }]),
      nth: value => locator([...spec, { by: 'nth', value }]),
      all: async () => {
        const length = await call('locator', spec, 'count');
        if (length > 80) throw Error('Narrow locator.all() to 80 visible elements or fewer.');
        return Array.from({ length }, (_, index) => locator([...spec, { by: 'nth', value: index }]));
      },
      filter: ({ hasText, hasNotText, has, hasNot } = {}) => {
        if (has !== undefined && !specs.has(has) || hasNot !== undefined && !specs.has(hasNot)) throw Error('Pass a locator to filter has or hasNot.');
        return locator([...spec, { by: 'filter', hasText: pattern(hasText), hasNotText: pattern(hasNotText),
          has: specs.get(has), hasNot: specs.get(hasNot) }]);
      },
      evaluate: (callback, arg) => inspect(callback, arg, spec),
      evaluateAll: (callback, arg) => inspect(callback, arg, spec, true),
      ...Object.fromEntries(${JSON.stringify(locatorMethods)}.map(method => [method, arg => call('locator', spec, method, arg)])),
      dragTo: (destination, options) => call('locator', spec, 'dragTo', { to: specs.get(destination), placement: options?.placement }),
      fillRichText: (bold, suffix = '') => call('locator', spec, 'fillRichText', typeof bold === 'string' ? { bold, suffix } : bold),
    });
    specs.set(result, spec);
    return result;
  };
  const page = surface('page', {
    ...Object.fromEntries(${JSON.stringify(locatorBuilders)}.map(method => [method, locator()[method]])),
    click: selector => locator().locator(selector).click(),
    fill: (selector, value) => locator().locator(selector).fill(value),
    selectOption: (selector, option) => locator().locator(selector).selectOption(option),
    check: selector => locator().locator(selector).check(),
    uncheck: selector => locator().locator(selector).uncheck(),
    press: (selector, key) => locator().locator(selector).press(key),
    hover: selector => locator().locator(selector).hover(),
    setInputFiles: (selector, files) => locator().locator(selector).setInputFiles(files),
    goto: url => call('act', { op: 'goto', url }),
    goBack: () => call('act', { op: 'back' }),
    goForward: () => call('act', { op: 'forward' }),
    url: () => state.url,
    viewportSize: () => state.viewport && { ...state.viewport },
    title: () => call('title'),
    evaluate: (callback, arg) => inspect(callback, arg),
    waitForSelector: async (selector, options) => {
      const target = locator().locator(selector);
      await target.waitFor(options);
      return ['hidden', 'detached'].includes(options?.state) ? null : target;
    },
    waitForURL: (url, options) => call('waitForURL', pattern(url), options),
    waitForLoadState: state => call('load', state),
    waitForTimeout: ms => call(${execute ? "'settle'" : "'pause'"}, ms),
    act: action => call('act', action),
    keyboard: surface('page.keyboard', {
      press: key => call('act', { op: 'press', key }),
      insertText: value => call('act', { op: 'type', value }),
      type: value => call('act', { op: 'type', value }),
    }),
    mouse: surface('page.mouse', {
      click: (x, y) => call('act', { op: 'click', at: { x, y } }),
      move: (x, y) => call('act', { op: 'hover', at: { x, y } }),
      wheel: (dx, dy) => call('act', { op: 'scroll', dx, dy }),
    }),
  });
  const hopper = surface('hopper', Object.fromEntries(
    ['see', 'find', 'read', 'options', 'box', 'canvasPixels', 'fill', 'choose', 'check', 'date', 'upload',
      'goTo', 'settle', 'done'].map(name => [name, (...args) => call(name, ...args)])
      .concat([['act', page.act], ['click', target => specs.has(target) ? target.click() :
        typeof target === 'string' && /^n\\d+$/.test(target) ? page.getByRef(target).click() :
          typeof target === 'string' && /^(?:text=|css=|[#.\\[])/.test(target) ? page.click(target) :
            page.act({ op: 'click', ...(typeof target === 'string' ? { label: target } : target) })], ['expect', (actual, ...args) => {
        const spec = specs.get(actual);
        if (!spec) return call('expect', actual, ...args);
        const matchers = ${JSON.stringify(Object.keys(locatorAssertions))};
        const matches = negated => surface('expect(locator)', Object.fromEntries(
          matchers.map(name => [name, (...values) => call('assertLocator', spec, name, negated, values)])
          .concat(negated ? [] : [['not', matches(true)]]),
        ));
        return matches(false);
      }]]),
  ));
  return { page, hopper, input };
})();
const { act, click } = hopper;
${execute ? 'const { see, find, read, options, box, canvasPixels, fill, choose, check, date, upload, goTo, settle, expect, done } = hopper;' : ''}
delete globalThis.__hopper;
delete globalThis.__hopperState;
${execute ? 'const input = programInput; delete globalThis.__hopperInputs;' : ''}
`;

export async function runBrowserCode(code, dispatch, readState = () => ({}), execution) {
  const limit = execution ? 12000 : 6000;
  if (typeof code !== 'string' || !code.trim() || code.length > limit) throw Error('Provide a script of up to ' + limit + ' characters');
  const program = execution && (await import('./mcp-program.mjs')).compileProgram(code);
  const { getQuickJS } = await import('quickjs-emscripten');
  const runtime = (await getQuickJS()).newRuntime();
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  let deadline = performance.now() + (execution ? 20000 : 12000);
  runtime.setInterruptHandler(() => performance.now() > deadline);
  const vm = runtime.newContext();
  let pending = Promise.resolve();
  let accepting = true;
  let calls = 0;
  let openCalls = 0;
  const promises = new Set();
  let timer;
  let result;
  let current;
  const statementRows = program && new Map();
  let statementsRun = 0;
  try {
    if (program) {
      vm.newFunction(program.mark, handle => {
        const id = vm.getNumber(handle);
        const statement = program.statements[id];
        let row = statementRows.get(id);
        if (!statement || ++statementsRun > 100000 || !row && statementRows.size >= 512) {
          throw Error('Program statement limit reached');
        }
        if (!row) {
          row = { ...statement, executions: 0, operations: [] };
          statementRows.set(id, row);
          execution.statements.push(row);
        }
        current = execution.last = { id, row, run: ++row.executions };
      }).consume(handle => vm.setProp(vm.global, program.mark, handle));
    }
    vm.newFunction('__hopper', input => {
      const encoded = vm.getString(input);
      if (++calls > (execution ? 128 : 24) || encoded.length > 7000) throw Error('Script browser-call limit reached');
      const args = JSON.parse(encoded);
      if (!Array.isArray(args)) throw Error('Invalid browser call');
      const reply = vm.newPromise();
      promises.add(reply);
      const statement = current;
      openCalls++;
      pending = pending.then(async () => {
        if (!accepting || performance.now() > deadline) return;
        try {
          const value = await (program ? execution.dispatch(statement, ...args) : dispatch(...args));
          const response = JSON.stringify({ value: value ?? null, state: readState() });
          if (response.length > (program ? 80000 : 18000)) throw Error('Browser response exceeds script limit');
          if (accepting) vm.newString(response).consume(value => reply.resolve(value));
        } catch (error) {
          if (accepting) vm.newError(String(error.message ?? error).split('\n', 1)[0].slice(0, 300)).consume(value => reply.reject(value));
        }
        openCalls--;
        if (accepting) {
          const jobs = runtime.executePendingJobs();
          jobs.error?.dispose();
        }
      });
      return reply.handle;
    }).consume(handle => vm.setProp(vm.global, '__hopper', handle));
    vm.newString(JSON.stringify(readState())).consume(handle => vm.setProp(vm.global, '__hopperState', handle));
    if (program) vm.newString(JSON.stringify(execution.inputs ?? {})).consume(handle =>
      vm.setProp(vm.global, '__hopperInputs', handle));
    vm.unwrapResult(vm.evalCode(setup(Boolean(program)))).dispose();
    const capture = program ? `const ${program.mark} = globalThis.${program.mark}; delete globalThis.${program.mark};` : '';
    const source = program ? '"use strict";\n' + program.code : code;
    result = vm.unwrapResult(vm.evalCode(`(async () => {
      ${capture}
      const encode = JSON.stringify;
      const result = await (async () => {\n${source}\n})();
      return encode(result === undefined ? null : result);
    })()`, program ? 'hopper_execute.js' : 'hopper_code.js'));
    const finished = vm.resolvePromise(result);
    const jobs = runtime.executePendingJobs();
    if (jobs.error) vm.unwrapResult(jobs);
    const timeout = new Promise((_, reject) => {
      const arm = () => {
        timer = setTimeout(() => reject(Error('Script timed out')), Math.max(1, deadline - performance.now()));
      };
      if (execution) execution.extendDeadline = ms => {
        clearTimeout(timer);
        deadline += ms;
        arm();
      };
      arm();
    });
    const settled = await Promise.race([finished, timeout]);
    const value = vm.unwrapResult(settled).consume(handle => vm.getString(handle));
    if (program && openCalls) throw Error('Await each browser operation before returning');
    if (value.length > 12000) throw Error('Script result exceeds 12000 characters');
    return JSON.parse(value);
  } finally {
    accepting = false;
    clearTimeout(timer);
    // Keep the session lock until any dispatched browser operation finishes.
    await pending.catch(() => {});
    result?.dispose();
    for (const promise of promises) promise.dispose();
    vm.dispose();
    runtime.dispose();
  }
}
