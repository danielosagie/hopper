import { blockedControl, getSearchUrl, paginationLink, readUrl } from '../src/navigation-guard.mjs';
import { onNode, readControl } from '../src/prove.mjs';
import { hopperEnv } from '../src/env.mjs';
import { parents } from '../src/observe.mjs';
import { screenshotOcr, visionSession } from '../src/vision.mjs';
import { localVision, opusVision } from '../src/vision-model.mjs';
import { browserSettle, captureBrowserRequests } from './mcp-motion.mjs';
import { locatorEdits, locatorError, locatorPaths, locatorPattern, locatorScope, observedPath, usesCurrentTextMatch } from './mcp-locator.mjs';
import { refOf, roleOf, targetName } from '../src/mcp-targets.mjs';
import { inspectElements } from './mcp-read.mjs';

const timeout = 4500;
const fillable = new Set([undefined, 'text', 'email', 'tel', 'url', 'number', 'date', 'search', 'time',
  'datetime-local', 'month', 'week', 'range']);
const shapeKey = new Map([['rectangle', 'r'], ['ellipse', 'o'], ['diamond', 'd']]);
const canvasProof = alreadyPresent => ({ verified: true, alreadyPresent, by: 'excalidraw scene' });
const text = (value, limit = 1200) => {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw Error('Invalid text argument');
  return value;
};
const requestsDocument = (href, rawHref) => /^https?:\/\//i.test(href ?? '') && !rawHref?.trim().startsWith('#');
function locatorAttribute(method, name) {
  if (method === 'getAttribute' && !/^(id|class|name|href|role|type|required|title|alt|placeholder|for|aria-[\w-]+)$/.test(name)) {
    throw Error('Attribute is unavailable');
  }
  return name;
}

const describe = node => onNode(node, function () {
  if (!this.isConnected || !this.getClientRects().length) return;
  const link = this.closest('a[href]');
  return { tag: this.localName, attrs: Object.fromEntries(Array.from(this.attributes, a => [a.name, a.value])),
    label: (this.getAttribute('aria-label') || this.innerText || this.value || '').trim(),
    inForm: Boolean(this.form || this.closest('form')), submit: Boolean(this.form && ['submit', 'image'].includes(this.type)),
    button: this.localName === 'button' || this.matches('input[type=button]'),
    href: link?.href, rawHref: link?.getAttribute('href') };
}, [], { isolated: true });

export function interactiveBrowser({ page, root, load, navigation, benchmark, visionModel, watchSockets }) {
  const settle = browserSettle(page);
  const history = [];
  const visits = [];
  const pendingCanvasEdits = new Set();
  let index = -1;

  async function recordVisit(landing, label) {
    if (landing.status >= 400) return;
    const url = new URL(landing.url);
    url.hash = '';
    if (visits.at(-1)?.url !== url.href) visits.push({ url: url.href, title: await page.title(), label });
  }

  async function goto(raw, offset = 0, label) {
    if (benchmark && offset) {
      const response = await (offset < 0 ? page.goBack() : page.goForward());
      if (!benchmark.url(page.url())) throw Error('No benchmark page in that direction');
      const landing = { url: page.url(), status: response?.status() };
      await recordVisit(landing, label);
      return landing;
    }
    const href = offset ? history[index + offset] : (benchmark?.url ?? readUrl)
      (text(raw, 3000), page.url(), { allowShoppingPage: true })?.href;
    if (!href) throw Error(offset ? 'No page in that direction' : 'Protected navigation destination');
    const landing = await load(href);
    if (history[index]?.split('#')[0] !== landing.url.split('#')[0]) pendingCanvasEdits.clear();
    if (offset) index += offset;
    else if (history[index] !== landing.url) history.splice(++index, Infinity, landing.url);
    await recordVisit(landing, label);
    return landing;
  }

  async function checkPoint(x, y) {
    const size = page.viewportSize();
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= size.width || y >= size.height) {
      throw Error('Point outside the viewport');
    }
    // Native input still passes through the document-start click guard.
    const element = await page.evaluateHandle(({ x, y }) => {
      let el = document.elementFromPoint(x, y);
      while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) {
        el = el.shadowRoot.elementFromPoint(x, y);
      }
      return el;
    }, { x, y });
    try {
      const match = element.asElement();
      if (!match) return;
      const blocked = await match.evaluate(el => el.closest('iframe,frame,object,embed,input[type=file],input[type=password],[data-sitekey]')?.localName);
      if (!blocked) return;
      if (blocked === 'iframe') {
        const frame = await match.contentFrame();
        if (frame && navigation.isAdmittedFrame(frame)) {
          const point = await match.evaluate((el, { x, y }) => {
            for (let parent = el; parent; parent = parent.parentElement) {
              const { transform, perspective, zoom } = getComputedStyle(parent);
              if (transform !== 'none' || perspective !== 'none' || Number(zoom) !== 1) return null;
            }
            const rect = el.getBoundingClientRect();
            return { x: x - rect.left - el.clientLeft, y: y - rect.top - el.clientTop };
          }, { x, y });
          const safe = point && await frame.evaluate(({ x, y }) => {
            let el = document.elementFromPoint(x, y);
            while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) {
              el = el.shadowRoot.elementFromPoint(x, y);
            }
            return el && !el.closest('iframe,frame,object,embed,input[type=file],input[type=password],[data-sitekey]');
          }, point);
          if (safe) return;
        }
      }
      throw Error('Protected pointer target');
    } finally { await element.dispose(); }
  }

  function vision(options) {
    return visionSession({ page, cdp: root, viewport: page.viewportSize(), checkPoint,
      healthy: async () => {
        if (!(await navigation.audit()).verified) throw Error('Browser guard could not be verified');
      }, publicRead: options?.publicRead && !navigation.hasWritten() }, {
      ...options, settle,
    });
  }

  async function point({ target, cloud = false }) {
    const publicRead = cloud === true && hopperEnv('HOPPER_VISION_CLOUD') === '1' && !navigation.hasWritten() &&
      !(await Promise.all(page.frames().map(frame => frame.locator('input, textarea, [contenteditable]').count().catch(() => 1)))).some(Boolean);
    const endpoint = hopperEnv('HOPPER_VISION_URL');
    return vision({ model: endpoint ? localVision(endpoint, { model: visionModel }) : undefined, ocr: image => screenshotOcr(image).catch(() => []),
      fallback: publicRead ? opusVision : undefined, publicRead }).point(text(target, 200), { useOcr: true });
  }

  async function screenshot({ width, height, format = 'jpeg' } = {}) {
    const viewport = page.viewportSize();
    const derived = width && !height ? { width, height: Math.round(width * viewport.height / viewport.width) } :
      height && !width ? { height, width: Math.round(height * viewport.width / viewport.height) } : viewport;
    const next = { width: width ?? derived.width, height: height ?? derived.height };
    if (!['jpeg', 'png'].includes(format) || Object.values(next).some(n => !Number.isInteger(n) || n < 240 || n > 1800)) {
      throw Error('Screenshot dimensions must be between 240 and 1800 pixels');
    }
    if (next.width !== viewport.width || next.height !== viewport.height) await page.setViewportSize(next);
    const { data: image } = await root.send('Page.captureScreenshot', {
      format, ...(format === 'jpeg' && { quality: 70 }), captureBeyondViewport: false,
    });
    return { image, mimeType: 'image/' + format, ...next };
  }

  async function inspectAction(action, node) {
    const target = node && await describe(node);
    if (node && !target) throw Error('Target is no longer visible. Use hopper_see for the current controls.');
    if (['click', 'follow'].includes(action.op) && target?.tag === 'a' && paginationLink(target.label, target.attrs, target.href, page.url())) {
      return { landing: await goto(target.href, 0, target.label) };
    }
    if (!benchmark && target && (target.submit || blockedControl(target.label, target.attrs, target.button))) throw Error('Protected control');
    if (target?.inForm && (target.attrs.type === 'file' || target.attrs.type === 'password')) throw Error('Protected field');
    if (action.op === 'follow' || !benchmark && action.op === 'click' && target?.href && !['', '#'].includes(target.attrs.href)) {
      if (!target?.href || 'download' in target.attrs) throw Error('Use follow on a visible link, or click a button that reveals the next view.');
      return { landing: await goto(target.href, 0, target.label) };
    }
    if (node && (node.tag === 'input' || node.tag === 'textarea' || node.tag === 'select') &&
        !['click', 'hover', 'scroll', 'select_text', 'wait_for', 'press', 'type'].includes(action.op)) throw Error('Use a typed field edit');
    return { target };
  }

  async function box(node) {
    const { quads } = await node.session.send('DOM.getContentQuads', { backendNodeId: node.backend });
    if (!quads?.length) throw Error('Target has no visible box');
    const [x1, y1, x2, y2, x3, y3, x4, y4] = quads[0];
    return { x: (x1 + x2 + x3 + x4) / 4, y: (y1 + y2 + y3 + y4) / 4 };
  }

  async function checkNodePoint(node, point, explainCover) {
    const state = await onNode(node, function ({ x, y }) {
      if (!this.isConnected || this.matches(':disabled') || this.closest('[aria-disabled="true"],[inert]')) return 'disabled';
      if (window !== window.top) {
        const rect = this.getBoundingClientRect();
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot && hit.shadowRoot.elementFromPoint(x, y) !== hit) {
        const next = hit.shadowRoot.elementFromPoint(x, y);
        if (!next) break;
        hit = next;
      }
      if (hit !== this && !this.contains(hit)) {
        return { covered: true, label: (hit?.getAttribute('aria-label') || hit?.innerText || hit?.localName || 'page overlay').trim().slice(0, 72) };
      }
      return 'ready';
    }, [point], { isolated: true });
    if (state === 'disabled') throw Error('Target is disabled. Check the earlier fields or use another visible control.');
    if (state?.covered) {
      const covering = await root.send('DOM.getNodeForLocation', {
        x: Math.round(point.x), y: Math.round(point.y), includeUserAgentShadowDOM: true,
      }).catch(() => null);
      throw explainCover?.(covering?.backendNodeId, state.label) ??
        Error('Covered by ' + state.label + '. Dismiss the overlay or scroll the target into view.');
    }
  }

  async function elementBox(node) {
    return onNode(node, function () {
      if (!this.isConnected || !this.getClientRects().length) return null;
      const { x, y, width, height } = this.getBoundingClientRect();
      return { x, y, width, height };
    }, [], { isolated: true });
  }

  async function canvasPixels(node, region = {}) {
    const { x = 0, y = 0, width = 32, height = 32 } = region;
    if (node.tag !== 'canvas' || ![x, y, width, height].every(Number.isSafeInteger) ||
        x < 0 || y < 0 || width < 1 || height < 1 || width * height > 4096) throw Error('Select a canvas and a region of up to 4096 pixels');
    return onNode(node, function ({ x, y, width, height }) {
      if (!this.isConnected || !this.getClientRects().length || x + width > this.width || y + height > this.height) {
        throw Error('Canvas region is unavailable');
      }
      // Drawing into another canvas leaves the application's canvas context alone.
      const copy = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      copy.drawImage(this, x, y, width, height, 0, 0, width, height);
      const { data } = copy.getImageData(0, 0, width, height);
      return { x, y, width, height, rgba: Array.from(data) };
    }, [{ x, y, width, height }], { isolated: true });
  }

  async function select(node, value) {
    return onNode(node, function (query) {
      const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const item = walker.currentNode;
        const start = query ? item.data.indexOf(query) : 0;
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(item, start);
        range.setEnd(item, query ? start + query.length : item.length);
        if (!range.getBoundingClientRect().width) continue;
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return selection.toString();
      }
    }, [value ?? ''], { isolated: true });
  }

  async function guardedKey(key, node) {
    if (typeof key !== 'string' || key.length > 45) throw Error('Provide a named key such as Escape, Tab, Enter or ArrowDown.');
    if (!/^(?:(?:Shift|Control|Meta|Alt|ControlOrMeta)\+){0,2}(?:Arrow(?:Up|Down|Left|Right)|Backspace|Delete|Escape|Tab|Enter|Space|Home|End|PageUp|PageDown|[a-z0-9])$/i.test(key)) {
      throw Error('Use a named key such as Escape, Tab, Enter or ArrowDown.');
    }
    if (/\+/.test(key) && !/^(?:Shift\+|(?:Control|Meta|ControlOrMeta)\+(?:Shift\+)?[ayz]$)/i.test(key)) {
      throw Error('Use a plain key, Shift with a key, or Ctrl/Meta+A, Y or Z.');
    }
    const allowed = function ({ key, benchmark }, focus = false) {
      if (focus) this.focus();
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      if (!el || focus && this !== el || el.closest('iframe,input[type=password],input[type=file],[inert],[aria-disabled=true]')) return false;
      if (benchmark || !/(?:^|\+)(?:Enter|Space)$/i.test(key)) return true;
      return !(el.form || el.closest('form,button,input,a,[role=button],[role=menuitem]'));
    };
    const options = { key, benchmark: Boolean(benchmark) };
    if (!(node ? await onNode(node, allowed, [options, true], { isolated: true }) : await page.evaluate(allowed, options))) {
      throw Error('Protected key target');
    }
    await page.keyboard.press(key);
  }

  async function canvasContains(request) {
    return page.evaluate(({ value, shape, at, to }) => {
      const stored = JSON.parse(localStorage.getItem('excalidraw') ?? '[]');
      if (!Array.isArray(stored)) throw Error('Excalidraw scene is unavailable');
      const elements = stored.filter(el => !el.isDeleted);
      if (!shape) return elements.some(el => el.type === 'text' && el.text === value);
      const canvas = document.querySelector('.excalidraw canvas');
      if (!canvas) throw Error('Excalidraw canvas is unavailable');
      const { left, top } = canvas.getBoundingClientRect();
      const { scrollX = 0, scrollY = 0, zoom } = JSON.parse(localStorage.getItem('excalidraw-state') ?? '{}');
      const scale = zoom?.value ?? 1;
      const x = (Math.min(at.x, to.x) - left) / scale - scrollX;
      const y = (Math.min(at.y, to.y) - top) / scale - scrollY;
      const width = Math.abs(at.x - to.x) / scale;
      const height = Math.abs(at.y - to.y) / scale;
      const near = (a, b) => Math.abs(a - b) <= 3 / scale;
      return elements.some(el => el.type === value && el.angle === 0 && near(el.x, x) && near(el.y, y) &&
        near(el.width, width) && near(el.height, height));
    }, request);
  }

  async function ensureCanvas({ op, value, at, to }) {
    const shape = op === 'canvas_shape';
    const key = shape ? shapeKey.get(value) : 't';
    if (!key) throw Error('Choose rectangle, ellipse or diamond');
    text(value);
    if (shape && (!at || !to || Math.abs(to.x - at.x) < 8 || Math.abs(to.y - at.y) < 8)) {
      throw Error('Provide two corners at least eight pixels apart in each direction');
    }
    const { width, height } = page.viewportSize();
    at ??= { x: Math.floor(width / 2), y: Math.floor(height / 2) };
    await page.locator('.excalidraw canvas').first().waitFor({ state: 'visible', timeout });
    const editing = page.locator('.excalidraw textarea[data-type="wysiwyg"]');
    if (await editing.count()) throw Error('Finish the active Excalidraw text edit first');
    const request = { value, shape, at, to };
    const edit = JSON.stringify(shape ? request : { value });
    if (await canvasContains(request)) {
      pendingCanvasEdits.delete(edit);
      return canvasProof(true);
    }
    if (pendingCanvasEdits.has(edit)) throw Error('Excalidraw has not confirmed the earlier edit. Check the scene.');
    for (const point of shape ? [at, to] : [at]) {
      await checkPoint(point.x, point.y);
      const canvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('.excalidraw canvas'), point);
      if (!canvas) throw Error('Choose an unobstructed point on the Excalidraw canvas');
    }
    await guardedKey(key);
    if (shape) {
      pendingCanvasEdits.add(edit);
      await vision().act({ op: 'drag', at, dx: to.x - at.x, dy: to.y - at.y });
    } else {
      await page.mouse.click(at.x, at.y);
      await editing.waitFor({ state: 'visible', timeout: 1500 });
      if (await editing.inputValue({ timeout: 1000 })) throw Error('Choose an empty point for the new text');
      await navigation.recordValue(value);
      pendingCanvasEdits.add(edit);
      await page.keyboard.insertText(value);
      await guardedKey('Escape');
      await editing.waitFor({ state: 'detached', timeout: 1500 });
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await canvasContains(request)) {
        pendingCanvasEdits.delete(edit);
        return canvasProof(false);
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Excalidraw has not confirmed the edit. Check the scene before retrying.');
  }

  async function primitive(action, node, explainCover) {
    const { op, value, at, to } = action;
    if (op === 'canvas_text' || op === 'canvas_shape') return ensureCanvas(action);
    if (op === 'goto' || op === 'back' || op === 'forward') {
      return { landing: await goto(action.url, op === 'back' ? -1 : op === 'forward' ? 1 : 0) };
    }
    if (op === 'follow' && value !== undefined && node) return { landing: await goto(await getSearchUrl(node, text(value, 200))) };
    if (op === 'wait_for') {
      if (node && value === undefined) {
        if (!await describe(node)) throw Error('Target is no longer visible. Use hopper_see for the current controls.');
        return {};
      }
      const query = text(value);
      await page.getByText(query, { exact: false }).first().waitFor({ state: 'visible', timeout });
      return { text: query };
    }
    if (op === 'select_text') {
      if (!node) throw Error('Select a text or region reference');
      const result = await select(node, value === undefined ? undefined : text(value));
      if (result === undefined) throw Error('Visible text did not match');
      return { text: result };
    }
    const { target, landing } = await inspectAction(action, node);
    if (landing) return { landing };
    if (op === 'press') {
      const need = await navigation.activate(() => guardedKey(action.key, node), { settle });
      return need ? { need, verified: false } : { key: action.key };
    }
    if (op === 'type') {
      const value = text(action.value);
      if (target?.inForm || target && !Object.hasOwn(node.attrs, 'contenteditable') && !['input', 'textarea'].includes(node.tag)) {
        throw Error('Use fill for form fields or select an editor');
      }
      const inForm = await page.evaluate(() => Boolean(document.activeElement?.form || document.activeElement?.closest('form')));
      if (!node && inForm) throw Error('Use fill for form fields');
      if (node) await onNode(node, function () { this.focus(); }, [], { isolated: true });
      if (await page.evaluate(() => document.activeElement?.matches('input[type=password],input[type=file]'))) {
        throw Error('Protected field');
      }
      const emptyCanvasEditor = await page.evaluate(() => {
        const input = document.activeElement;
        return input?.matches('.excalidraw textarea[data-type="wysiwyg"]') && input.value === '';
      });
      if (emptyCanvasEditor && await canvasContains({ value })) {
        await guardedKey('Escape');
        return canvasProof(true);
      }
      await navigation.recordValue(value);
      await page.keyboard.insertText(value);
      return {};
    }
    if (op === 'scroll') {
      const dx = action.dx ?? 0;
      const dy = action.dy ?? 500;
      if (![dx, dy].every(n => Number.isFinite(n) && Math.abs(n) <= 3000)) throw Error('Invalid scroll distance');
      if (node) await onNode(node, function () { this.scrollIntoView({ block: 'center' }); }, [], { isolated: true });
      if (at) {
        await checkPoint(at.x, at.y);
        await page.mouse.move(at.x, at.y);
      }
      if (!node || action.dx !== undefined || action.dy !== undefined) await page.mouse.wheel(dx, dy);
      return {};
    }
    if (node) await node.session.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backend });
    const start = at ?? (node && await box(node));
    if (!start) throw Error('Provide a reference or viewport coordinates');
    await checkPoint(start.x, start.y);
    if (op === 'hover') {
      await page.mouse.move(start.x, start.y);
      return {};
    }
    if (op === 'click' && node && node.tag !== 'canvas') {
      await checkNodePoint(node, start, explainCover);
      const need = await navigation.activate(() => page.mouse.click(start.x, start.y),
        { navigationExpected: requestsDocument(target?.href, target?.rawHref) || target?.submit, settle });
      return need ? { need, label: target?.label, verified: false } : {};
    }
    if (op !== 'click' && op !== 'drag') throw Error('Use click or drag with a visible ref or viewport coordinates.');
    if (op === 'drag' && !to) throw Error('Provide drag destination coordinates');
    let result;
    const need = await navigation.activate(async () => {
      result = await vision().act({ op, at: start, ...(to && { dx: to.x - start.x, dy: to.y - start.y }),
        check: { minChange: 1 / (64 * 48) } });
    }, { settle });
    if (need) return { need, label: target?.label, verified: false };
    return { pixels: result.check.change, verified: result.check.pass, unchanged: result.unchanged };
  }

  async function locator(spec, legacy, startFrame, depth = 0) {
    if (!Array.isArray(spec) || !spec.length || spec.length > 8 || depth > 3) throw Error('Narrow the locator chain.');
    let current = startFrame ?? page;
    let frame = startFrame ?? page.mainFrame();
    for (const { by, value, name, exact = legacy, has, hasNot, hasText, hasNotText } of spec) {
      if (by === 'css') {
        const selector = text(value, 350);
        current = current.locator(/^(?:text|css)=/.test(selector) ? selector : 'css=' + selector);
      }
      else if (by === 'frame') {
        const target = current.locator('css=' + text(value, 350)).filter({ visible: true });
        if (await target.count() !== 1) throw Error('Select one visible and admitted iframe with frameLocator.');
        const handle = await target.elementHandle({ timeout });
        try {
          frame = await handle.contentFrame();
          if (!frame || !navigation.isAdmittedFrame(frame)) throw Error('Protected frame');
          current = frame;
        } finally {
          await handle.dispose();
        }
      }
      else if (by === 'role') {
        const matcher = name === undefined ? undefined : locatorPattern(name);
        current = current.getByRole(text(value, 40), { name: matcher, exact });
      }
      else if (by === 'label') current = current.getByLabel(locatorPattern(value), { exact });
      else if (by === 'text') current = current.getByText(locatorPattern(value), { exact });
      else if (by === 'placeholder') current = current.getByPlaceholder(locatorPattern(value), { exact });
      else if (by === 'testId') current = current.getByTestId(locatorPattern(value));
      else if (by === 'filter' && 'filter' in current) {
        const contained = async query => {
          if (!query) return;
          if (query.some(part => part.by === 'frame')) throw Error('Keep filter locators in their containing frame.');
          return (await locator(query, legacy, frame, depth + 1)).raw;
        };
        current = current.filter({ has: await contained(has), hasNot: await contained(hasNot),
          hasText: hasText === undefined ? undefined : locatorPattern(hasText),
          hasNotText: hasNotText === undefined ? undefined : locatorPattern(hasNotText) });
      }
      else if (by === 'nth' && Number.isInteger(value) && Math.abs(value) < 1000 && 'nth' in current) current = current.nth(value);
      else throw Error('Use locator, getByRole, getByLabel, getByText, getByPlaceholder or frameLocator.');
    }
    if (!('nth' in current)) throw Error('Select an element within the page or iframe.');
    return { found: current.filter({ visible: true }), raw: current, frame };
  }

  async function observedFrame(frame, observed) {
    const parent = frame.parentFrame();
    if (!parent) return observed.find(node => node.frameSlot === '0:0')?.frame;
    const parentId = await observedFrame(parent, observed);
    if (!parentId) return;
    const handle = await frame.frameElement();
    try {
      const [path] = await handle.evaluate(locatorPaths);
      return observed.find(node => node.frame === parentId && node.contentFrame && observedPath(node) === path)?.contentFrame;
    } finally { await handle.dispose(); }
  }

  async function snapshotMatches(found, frame, view, limit = 8) {
    const paths = await found.evaluateAll(locatorPaths, limit);
    if (!paths.length) return [paths, []];
    const observed = [...view.nodes.values()];
    const top = observed.find(node => node.frameSlot === '0:0')?.frame;
    const id = await observedFrame(frame, observed);
    return [paths, observed.filter(node => (id ? node.frame === id : node.frame !== top) &&
      node.documentURL === frame.url() && paths.includes(observedPath(node)))];
  }

  async function locate(spec, method, arg, context, part) {
    if (!Array.isArray(spec) || !spec.length || spec.length > 8) throw Error('Invalid locator');
    const view = context.current();
    const singular = !['count', 'allTextContents', 'allInnerTexts', 'evaluate', 'evaluateAll'].includes(method) &&
      (method !== 'isVisible' || context.captureVisible) &&
      (method !== 'waitFor' || !arg?.state || arg.state === 'visible');
    const step = singular ? context.step : undefined;
    if (spec.length === 1 && spec[0].by === 'ref') {
      const rebound = await step?.resolve(view, spec, part);
      if (rebound) return { node: rebound };
      const node = view.nodes.get(spec[0].value);
      if (!node) throw context.unavailable(spec[0].value, method, arg);
      await step?.observe(view, node, spec, part);
      return { node };
    }
    const { found: matches, raw, frame } = await locator(spec, context.legacy);
    const fileInput = method === 'setInputFiles';
    const found = fileInput ? matches.and(frame.locator('input[type="file"]')) : matches;
    // A regular expression or collection position selects today's text.
    if (step && !usesCurrentTextMatch(spec, method)) {
      const frameId = await observedFrame(frame, [...view.nodes.values()]);
      const prefix = locatorScope(spec);
      const scope = prefix && (async () => {
        const { raw: container } = await locator(prefix, context.legacy);
        const paths = new Set(await container.evaluateAll(locatorPaths, 4097));
        if (paths.size > 4096) throw Error('Narrow the locator scope to 4096 elements or fewer.');
        return node => [...parents(node.parent)].some(parent => parent.type === 1 && paths.has(observedPath(parent)));
      });
      const rebound = frameId && await step.resolve(view, spec, part, frameId, scope);
      if (rebound) return { node: rebound };
    }
    const needsNode = locatorEdits.has(method) || ['inputValue', 'isChecked'].includes(method);
    if (!step && !needsNode) return { found, raw, frame };
    const [paths, nodes] = await snapshotMatches(found, frame, view);
    if (paths.length === 1 && nodes.length === 1) {
      await step?.observe(view, nodes[0], spec, part);
      return { found, raw, frame, node: nodes[0] };
    }
    if (!needsNode) return { found, raw, frame };
    if (paths.length > 1 || nodes.length > 1) throw locatorError(view, spec, method, nodes, arg, true);
    const query = spec.at(-1);
    const name = query.by === 'role' ? query.name : query.value;
    if (!context.legacy && ['label', 'role'].includes(query.by) && typeof name === 'string' &&
        spec.slice(0, -1).every(part => part.by === 'frame')) {
      const id = await observedFrame(frame, [...view.nodes.values()]);
      const candidates = [...view.entries.values()].filter(entry => entry.node.frame === id &&
        (!fileInput || entry.controlKind === 'file') &&
        (query.by === 'role' ? roleOf(entry) === query.value : entry.kind === 'control') &&
        targetName(entry.label ?? entry.text) === targetName(name));
      if (candidates.length > 1) throw locatorError(view, spec, method, candidates.map(entry => entry.node), arg);
      if (candidates.length === 1) {
        const node = candidates[0].node;
        await step?.observe(view, node, spec, part);
        return { node, resolvedByLabel: true };
      }
    }
    if (paths.length && context.legacy) return { found, raw, frame };
    if (paths.length || locatorEdits.has(method)) throw locatorError(view, spec, method, [], arg);
    return { found, raw, frame };
  }

  function fieldDetails(el = this) {
    if (!el.matches('input:not([type=hidden],[type=password]),select,textarea')) throw Error('Select a visible form field');
    const visibleText = node => node?.getClientRects().length && getComputedStyle(node).visibility === 'visible' ? node.innerText : '';
    const labels = [...(el.labels ?? [])].map(visibleText);
    const refs = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map(id => visibleText(el.getRootNode().getElementById?.(id)));
    const label = [labels.join(' '), refs.join(' '), el.getAttribute('aria-label'), el.title]
      .find(value => value?.trim())?.trim().replace(/\s+/g, ' ');
    return { label: label ?? null, required: el.required || el.getAttribute('aria-required') === 'true', type: el.type };
  }

  async function locatorOperation(spec, method, arg, context) {
    const { found, raw, frame, node, resolvedByLabel } = await locate(spec, method, arg, context);
    if (method === 'evaluate' || method === 'evaluateAll') {
      const view = context.current();
      const [paths, nodes] = node ? [['ref'], [node]] : await snapshotMatches(found, frame, view, 81);
      if (paths.length > 80) throw Error('Narrow evaluateAll to 80 visible elements or fewer.');
      if (method === 'evaluate' && (paths.length !== 1 || nodes.length !== 1)) {
        throw locatorError(view, spec, method, nodes, undefined, paths.length > 1 || nodes.length > 1);
      }
      const projected = inspectElements(nodes);
      if (method === 'evaluate' && !projected.length) throw Error('Select a visible, readable element to evaluate.');
      return projected;
    }
    if (node && context.action && locatorEdits.has(method)) {
      const proof = await context.action(node, method, arg,
        async dest => (await locate(dest, 'dragTo', { sourceRef: refOf(node), placement: arg?.placement }, context, 'to')).node);
      return resolvedByLabel ? { ...proof, resolvedBy: 'compiled label' } : proof;
    }
    if (node && context.fieldValue && method === 'inputValue') return context.fieldValue(node, found);
    if (!found) {
      if (method === 'count') return 1;
      if (method === 'isVisible' || method === 'waitFor') return true;
      if (method === 'boundingBox') return elementBox(node);
      if (method === 'field') return onNode(node, fieldDetails, [], { isolated: true });
      return onNode(node, function (method, arg) {
        if (method === 'isChecked') return this.checked ?? this.getAttribute('aria-checked') === 'true';
        if (method === 'getAttribute') return this.getAttribute(arg);
        if (method === 'innerText' || method === 'textContent') return (this.innerText ?? '').slice(0, 11000);
        throw Error('Use a semantic or CSS locator for this operation.');
      }, [method, locatorAttribute(method, arg)], { isolated: true });
    }
    if (method === 'count') return found.filter({ visible: true }).count();
    if (method === 'waitFor') {
      const state = arg?.state ?? 'visible';
      if (!['visible', 'hidden', 'attached', 'detached'].includes(state)) throw Error('Use waitFor with visible, hidden, attached or detached.');
      return raw.waitFor({ state, timeout: Math.min(timeout, Number(arg?.timeout) > 0 ? Number(arg.timeout) : timeout) });
    }
    if (method === 'allTextContents' || method === 'allInnerTexts') return found.evaluateAll(elements => elements.filter(el =>
      el.getClientRects().length && getComputedStyle(el).visibility === 'visible' && !el.closest('script,style'))
      .slice(0, 80).map(el => (el.innerText || '').slice(0, 300)));
    if (method === 'isVisible') return found.isVisible();
    const count = await found.count();
    if (count !== 1) {
      const view = context.current();
      const [, nodes] = await snapshotMatches(found, frame ?? page.mainFrame(), view);
      throw locatorError(view, spec, method, nodes, arg, count > 1);
    }
    if (method === 'field') return found.evaluate(fieldDetails, undefined, { timeout });
    if (method === 'innerText' || method === 'textContent') return (await found.innerText({ timeout })).slice(0, 11000);
    if (method === 'getAttribute') {
      return found.getAttribute(locatorAttribute(method, arg), { timeout });
    }
    if (method === 'isChecked') return node ? checked(node) : found.isChecked({ timeout });
    if (method === 'inputValue') {
      if (await found.evaluate(el => el.matches('input[type=password],input[type=file],input[type=hidden]'))) throw Error('Protected field');
      return (await found.inputValue({ timeout })).slice(0, 2000);
    }
    if (method === 'boundingBox') return found.boundingBox({ timeout });
    if (['fill', 'selectOption', 'check', 'uncheck'].includes(method)) {
      const type = await found.evaluate(el => ({
        disabled: el.matches(':disabled,input[type=password],input[type=file],input[type=hidden]'),
        tag: el.localName, contentEditable: el.isContentEditable,
        type: el.getAttribute('type')?.toLowerCase(),
      }), undefined, { timeout });
      if (type.disabled) throw Error('Protected field');
      if (method === 'fill' && (type.tag === 'textarea' || type.contentEditable ||
          type.tag === 'input' && fillable.has(type.type))) {
        if (typeof arg !== 'string' || arg.length > 1200) throw Error('Invalid field value');
        await navigation.recordValue(arg);
        await found.fill(arg, { timeout });
        const onPage = type.contentEditable ? await found.innerText({ timeout }) : await found.inputValue({ timeout });
        if (onPage !== arg) throw Error('Field value did not match');
        return { verified: true, onPage };
      }
      if (method === 'selectOption' && type.tag === 'select') {
        const value = typeof arg === 'string' ? arg : arg?.label ?? arg?.value;
        await navigation.recordValue(text(value, 300));
        const selected = await found.selectOption(typeof arg === 'string' ? arg : arg.label ? { label: value } : { value }, { timeout });
        return { verified: selected.length === 1 && selected[0] === await found.inputValue({ timeout }), onPage: selected };
      }
      if (['check', 'uncheck'].includes(method) && type.tag === 'input' && ['checkbox', 'radio'].includes(type.type)) {
        const checked = method === 'check';
        await navigation.recordValue(checked);
        await found.setChecked(checked, { timeout });
        return { verified: await found.isChecked({ timeout }) === checked, onPage: checked };
      }
      throw Error('Operation does not match the field');
    }
    if (method === 'click' || method === 'hover') {
      const match = await found.evaluate(el => ({
        href: el.closest('a[href]')?.href, rawHref: el.closest('a[href]')?.getAttribute('href'),
        download: el.closest('a')?.hasAttribute('download'),
        type: el.type, activeForm: Boolean(el.form || el.closest('form')),
        button: el.localName === 'button' || el.matches('input[type=button]'),
        label: (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '').trim(),
        attrs: Object.fromEntries(Array.from(el.attributes, a => [a.name, a.value])),
        point: (() => {
          if (window.top !== window || el.matches(':disabled') || el.closest('[inert],[aria-disabled="true"]') ||
              el.getAnimations().some(animation => animation.playState === 'running')) return null;
          const rect = el.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          const hit = el.getRootNode().elementFromPoint(x, y);
          return hit === el || el.contains(hit) ? { x, y } : null;
        })(),
      }));
      if (method === 'click' && paginationLink(match.label, match.attrs, match.href, page.url())) {
        return { landing: await goto(match.href, 0, match.label) };
      }
      if (match.download || ['file', 'password'].includes(match.type) || !benchmark &&
          (blockedControl(match.label, match.attrs, match.button) || match.activeForm && ['submit', 'image'].includes(match.type))) {
        throw Error('Protected control');
      }
      if (!benchmark && method === 'click' && match.href && !['', '#'].includes(match.rawHref)) {
        return { landing: await goto(match.href, 0, match.label) };
      }
      const direct = method === 'click' && match.point;
      if (!direct) await found.scrollIntoViewIfNeeded({ timeout });
      const screen = direct || await found.boundingBox({ timeout });
      if (!screen) throw Error('Locator has no visible bounds');
      await checkPoint(screen.x + (direct ? 0 : screen.width / 2), screen.y + (direct ? 0 : screen.height / 2));
      if (method === 'hover') {
        await found.hover({ timeout });
        return {};
      }
      const need = await navigation.activate(() => direct ? page.mouse.click(direct.x, direct.y) : found.click({ timeout }),
        { navigationExpected: requestsDocument(match.href, match.rawHref) || match.activeForm && match.type === 'submit', settle });
      return need ? { label: match.label, need, verified: false } : benchmark ? { verified: true } : {};
    }
    throw Error('Unsupported locator operation');
  }

  async function richText(node, bold, suffix = '') {
    if (typeof bold !== 'string' || !bold.trim() || typeof suffix !== 'string' || bold.length + suffix.length > 1200 ||
        /[\r\n]/.test(bold + suffix)) throw Error('Use rich_text with a single-line bold value and optional plain suffix.');
    const read = () => onNode(node, function () {
      if (!this.isConnected || !this.isContentEditable) return [];
      const chunks = [];
      const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (!text.data) continue;
        let mark = false;
        for (let el = text.parentElement; el && el !== this; el = el.parentElement) {
          if (el.matches('strong,b') || /^(?:bold|[6-9]00)$/.test(el.style.fontWeight)) mark = true;
        }
        if (chunks.at(-1)?.bold === mark) chunks.at(-1).text += text.data;
        else chunks.push({ text: text.data, bold: mark });
      }
      return chunks;
    }, [], { isolated: true });
    const intended = [{ text: bold, bold: true }, ...(suffix ? [{ text: suffix, bold: false }] : [])];
    const matches = actual => JSON.stringify(actual) === JSON.stringify(intended);
    const before = await read();
    if (matches(before)) return { verified: true, alreadyPresent: true, onPage: before };
    const focused = await onNode(node, function () {
      if (!this.isConnected || !this.isContentEditable || this.closest('[inert],[aria-disabled="true"]') ||
          this.parentElement?.isContentEditable) return false;
      this.focus();
      return this.getRootNode().activeElement === this;
    }, [], { isolated: true });
    if (!focused) throw Error('Use rich_text on the editable region itself.');
    await navigation.recordValue(bold + suffix);
    const need = await navigation.activate(async () => {
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      const toggled = await onNode(node, function () {
        return this.getRootNode().activeElement === this && !document.queryCommandState('bold');
      }, [], { isolated: true });
      if (toggled) await page.keyboard.press('ControlOrMeta+b');
      await page.keyboard.insertText(bold);
      if (suffix) {
        const marked = await read();
        if (marked?.at(-1)?.bold) await page.keyboard.press('ControlOrMeta+b');
        await page.keyboard.insertText(suffix);
      }
    }, { settle });
    if (need) return { verified: false, need };
    const onPage = await read();
    return { verified: matches(onPage), onPage,
      ...(!matches(onPage) && { error: 'The editor did not retain the requested formatting. Inspect the visible editor.' }) };
  }

  async function sortableMove(source, destination, explainCover) {
    for (const node of [source, destination]) {
      await node.session.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backend });
    }
    const start = await box(source);
    const end = await box(destination);
    await checkPoint(start.x, start.y);
    await checkPoint(end.x, end.y);
    await checkNodePoint(source, start, explainCover);
    await checkNodePoint(destination, end, explainCover);
    const need = await navigation.activate(async () => {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      try {
        await page.mouse.move(end.x, end.y, { steps: 18 });
      } finally {
        await page.mouse.up();
      }
    }, { settle });
    return need ? { verified: false, need } : {};
  }

  async function pickerValues(node, allowInput) {
    const current = (node.tag !== 'input' || allowInput) && await onNode(node, readControl, [], { isolated: true });
    const rendered = await onNode(node, function () {
      if (!this.isConnected) return [];
      if (this.matches('button[role=combobox],button[aria-haspopup=listbox],button[aria-haspopup=menu]')) {
        return [(this.innerText || '').trim()];
      }
      const selector = '[class*="__single-value"],[class*="-singleValue"],[class*="select-selection-item"],[class*="__multi-value__label"]';
      let scope = this;
      for (let i = 0; scope && i < 4; i++, scope = scope.parentElement) {
        const inputs = scope.querySelectorAll('[role=combobox]');
        if (inputs.length > 1 || scope === document.body) break;
        const values = [...scope.querySelectorAll(selector)].filter(node => node.getClientRects().length)
          .map(node => (node.innerText || node.getAttribute('title') || '').trim()).filter(Boolean);
        for (const remove of scope.querySelectorAll('[aria-label^="Remove "]')) {
          const name = remove.getAttribute('aria-label').slice(7).trim();
          if ([...remove.parentElement.children].some(sibling => sibling !== remove && sibling.getClientRects().length &&
              sibling.innerText?.trim() === name)) values.push(name);
        }
        if (values.length) return values;
      }
      return [];
    }, [], { isolated: true });
    return [current, ...(rendered ?? [])].filter(value => typeof value === 'string' && value.trim());
  }

  async function searchPicker(node, value) {
    const ready = await onNode(node, function () {
      if (!this.isConnected || !this.matches('input[role=combobox]:not([readonly]):not(:disabled)') ||
          this.closest('[inert],[aria-disabled="true"]') || !['text', 'search'].includes(this.type)) return false;
      this.focus();
      this.select();
      return this.getRootNode().activeElement === this;
    }, [], { isolated: true });
    if (!ready) return false;
    await navigation.recordValue(value);
    const need = await navigation.activate(() => value ? page.keyboard.insertText(value) : page.keyboard.press('Backspace'), { settle });
    if (need) throw Error(need);
    return true;
  }

  async function typePicker(node, value) {
    if (!await searchPicker(node, value)) throw Error('The combobox does not accept typed text. Use selectOption.');
    const onPage = await onNode(node, function () { return this.value; }, [], { isolated: true });
    return { onPage, verified: onPage === value,
      ...(onPage !== value && { error: 'The combobox did not retain the typed text. Use selectOption for an available option.' }) };
  }

  function nativeOption(node, option) {
    return onNode(node, function (option) {
      const options = [...this.options];
      const available = options.filter(item => !item.disabled && !item.closest('optgroup[disabled]'));
      const matches = available.filter(item => typeof option === 'string' ? item.value === option || item.label === option :
        option.label !== undefined ? item.label === option.label :
          option.value !== undefined ? item.value === option.value : options[option.index] === item);
      return { matches: matches.map(item => item.label), available: available.slice(0, 12).map(item => item.label) };
    }, [option], { isolated: true });
  }

  function checked(node) {
    return onNode(node, function () {
      if (!this.matches('input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]')) {
        throw Error('Select a checkbox, switch or radio.');
      }
      return this.checked ?? this.getAttribute('aria-checked') === 'true';
    }, [], { isolated: true });
  }

  async function inputValue(node) {
    if (node.tag === 'input' && ['hidden', 'password', 'file'].includes(node.attrs.type)) throw Error('Protected field');
    if (node.attrs.role === 'combobox') return (await pickerValues(node, true)).at(-1) ?? '';
    return onNode(node, function () {
      if (typeof this.value === 'string') return this.value.slice(0, 2000);
      if (this.isContentEditable) return this.innerText.slice(0, 2000);
      return (this.innerText || '').trim().slice(0, 2000);
    }, [], { isolated: true });
  }

  async function commitDateText(node, value) {
    const need = await navigation.activate(async () => {
      await guardedKey('Escape', node);
      await onNode(node, function () { this.blur(); }, [], { isolated: true });
    }, { settle });
    if (need) return { need, verified: false };
    await settle();
    const onPage = await inputValue(node);
    return { onPage, verified: onPage === value, ...(onPage !== value && {
      error: 'The date picker did not retain the typed date. Check its format or choose the dates on the calendar.',
    }) };
  }

  return { goto, primitive, screenshot, point, locatorOperation, recordVisit, visits: () => visits.slice(),
    elementBox, canvasPixels, settle, pickerValues, searchPicker, typePicker, richText, sortableMove, nativeOption, checked, inputValue, commitDateText,
    readField: node => onNode(node, readControl, [], { isolated: true }),
    requireDry: () => navigation.requireDry?.(),
    captureRequests: () => captureBrowserRequests(page.context(), watchSockets),
    url: () => page.url(), title: () => page.title(),
    viewport: () => page.viewportSize(),
    waitForLoad: state => page.waitForLoadState(['load', 'networkidle'].includes(state) ? state : 'domcontentloaded', { timeout }),
  };
}
