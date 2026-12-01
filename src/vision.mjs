import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { clean, observeSessions, textOf } from './observe.mjs';
import { compilePage } from './page-view.mjs';
import { observeMap, mapUrl, pannedMapUrl, placeUrl } from './vision-maps.mjs';

const exec = promisify(execFile);
const normalized = value => clean(value).toLowerCase();
const finite = (...values) => values.every(Number.isFinite);
const point = box => ({ x: Math.round(box[0] + box[2] / 2), y: Math.round(box[1] + box[3] / 2) });
const digest = value => createHash('sha256').update(value).digest('hex');
const shortcuts = new Map([
  ['Escape', ['Escape', 'Escape', 27]], ['Enter', ['Enter', 'Enter', 13]], ['Tab', ['Tab', 'Tab', 9]],
  ['Backspace', ['Backspace', 'Backspace', 8]], ['Delete', ['Delete', 'Delete', 46]], ['Space', [' ', 'Space', 32]],
  ...['Left', 'Up', 'Right', 'Down'].map((key, index) => ['Arrow' + key, ['Arrow' + key, 'Arrow' + key, 37 + index]]),
]);

export async function screenshotOcr(image, { mode = '11' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'fc-ocr-'));
  try {
    await writeFile(join(directory, 'screen.png'), image);
    const { stdout } = await exec('tesseract', ['screen.png', 'stdout', '--psm', mode, 'tsv'], { cwd: directory, timeout: 8000 });
    const groups = new Map();
    for (const line of stdout.split('\n').slice(1)) {
      const [level, page, block, paragraph, row, , left, top, width, height, confidence, text] = line.split('\t');
      if (level !== '5' || Number(confidence) < 30 || !text?.trim()) continue;
      const id = [page, block, paragraph, row].join(':');
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ text, box: [left, top, width, height].map(Number) });
    }
    return [...groups.values()].map(words => {
      const x = Math.min(...words.map(w => w.box[0]));
      const y = Math.min(...words.map(w => w.box[1]));
      const right = Math.max(...words.map(w => w.box[0] + w.box[2]));
      const bottom = Math.max(...words.map(w => w.box[1] + w.box[3]));
      return { text: words.map(w => w.text).join(' '), box: [x, y, right - x, bottom - y] };
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

export function visionSession(tab, { model, fallback, ocr = screenshotOcr, evidence, ready, settleMs = 400,
  settle = () => wait(settleMs) } = {}) {
  const { page, cdp, viewport } = tab;
  const mouse = (type, position, params = {}) => cdp.send('Input.dispatchMouseEvent', { type, ...position, ...params });
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  let modelCalls = 0;
  let pending = Promise.resolve();
  const serial = fn => {
    const operation = pending.then(fn);
    pending = operation.catch(() => {});
    return operation;
  };
  const inside = p => finite(p?.x, p?.y) && p.x >= 0 && p.y >= 0 && p.x < viewport.width && p.y < viewport.height;

  async function capture() {
    await tab.healthy();
    const cursor = tab.cursor && page.locator('[data-fc-cursor]');
    const marked = cursor && await cursor.count() === 1;
    if (marked) await cursor.evaluate(node => { node.style.visibility = 'hidden'; });
    try {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      return Buffer.from(data, 'base64');
    } finally {
      if (marked) await cursor.evaluate(node => { node.style.visibility = 'visible'; }, undefined, { timeout: 1000 }).catch(() => {});
    }
  }

  async function compile() {
    await tab.healthy();
    const snapshot = await observeSessions([cdp], false);
    const compiled = compilePage(snapshot, page.url());
    const primary = compiled.nodes.filter(n => n.box && n.box[0] < viewport.width && n.box[1] < viewport.height &&
      n.box[0] + n.box[2] > 0 && n.box[1] + n.box[3] > 0);
    const canvas = primary.some(n => n.tag === 'canvas' && n.box[2] * n.box[3] > viewport.width * viewport.height / 3);
    const controls = primary.filter(n => /^(?:button|input|a|summary)$/.test(n.tag) ||
      /^(?:button|menuitem|searchbox|tab)$/.test(n.attrs.role ?? ''));
    const candidates = new Map(compiled.actions.map(a => [a.node.backend, { node: a.node, label: a.label }]));
    for (const node of controls) {
      const label = clean(node.attrs['aria-label'] || node.attrs.title || node.attrs.placeholder || textOf(node, 4));
      if (label && !candidates.has(node.backend)) candidates.set(node.backend, { node, label });
    }
    return { view: compiled.view, canvas, candidates: [...candidates.values()] };
  }

  async function domPoint(target, compiled) {
    const hits = compiled.candidates.filter(row => normalized(row.label) === normalized(target));
    const points = [];
    for (const { node, label } of hits) {
      const box = await cdp.send('DOM.getContentQuads', { backendNodeId: node.backend }).catch(() => ({}));
      const quad = box.quads?.[0];
      if (!quad?.length) continue;
      const xy = point([Math.min(quad[0], quad[6]), Math.min(quad[1], quad[3]), Math.abs(quad[2] - quad[0]), Math.abs(quad[7] - quad[1])]);
      if (inside(xy)) points.push({ ...xy, by: 'dom', reason: label });
    }
    return points.length === 1 ? points[0] : undefined;
  }

  async function readOcr(image) {
    if (!ocr) return [];
    return ocr(image);
  }

  async function ground(target, { useOcr = false, forceModel = false, useFallback = false, image } = {}) {
    if (typeof target !== 'string' || !target.trim() || target.length > 200) throw Error('Supply a target label of up to 200 characters');
    if (!forceModel && !useFallback) {
      const match = await domPoint(target, await compile());
      if (match) return match;
    }
    const screen = image ?? await capture();
    if (useOcr && !forceModel && !useFallback) {
      const boxes = (await readOcr(screen)).filter(row => normalized(row.text) === normalized(target));
      if (boxes.length === 1 && inside(point(boxes[0].box))) return { ...point(boxes[0].box), by: 'ocr', reason: boxes[0].text };
    }
    const cloud = tab.publicRead && fallback;
    async function ask(provider, providerName) {
      modelCalls++;
      const found = await provider({ target, image: screen, ...viewport, publicRead: tab.publicRead });
      if (!found || !inside(found) || typeof found.reason !== 'string' || !found.reason.trim() || found.reason.length > 300) {
        throw Error('Vision model did not return a valid viewport point');
      }
      return { x: found.x, y: found.y, by: 'model', provider: providerName, reason: found.reason, model: found.model };
    }
    if (useFallback && cloud) return ask(cloud, 'fallback');
    if (!model) {
      if (cloud) return ask(cloud, 'fallback');
      throw Error('Target not found and no vision model is configured');
    }
    try { return await ask(model, 'local'); }
    catch (error) { if (!cloud) throw error; }
    return ask(cloud, 'fallback');
  }

  async function pixels(image, region) {
    return page.evaluate(async ({ data, region }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(64, 48);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const source = region ?? [0, 0, bitmap.width, bitmap.height];
      context.drawImage(bitmap, ...source, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      return [...context.getImageData(0, 0, canvas.width, canvas.height).data];
    }, { data: image.toString('base64'), region });
  }

  async function compare(before, after, region) {
    if (digest(before) === digest(after)) return 0;
    const a = await pixels(before, region);
    const b = await pixels(after, region);
    let differs = 0;
    for (let index = 0; index < a.length; index += 4) {
      if (Math.max(Math.abs(a[index] - b[index]), Math.abs(a[index + 1] - b[index + 1]),
        Math.abs(a[index + 2] - b[index + 2])) >= 24) differs++;
    }
    return differs / (a.length / 4);
  }

  async function labels(image) {
    const compiled = await compile();
    const dom = await page.evaluate(() => {
      const texts = [...document.querySelectorAll('h1, h2, h3, [role=heading], [role=option], [role=treeitem], .leaflet-tooltip')];
      return texts.filter(el => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight &&
          getComputedStyle(el).visibility === 'visible';
      }).map(el => (el.innerText || el.getAttribute('aria-label') || '').trim()).filter(Boolean);
    });
    if (dom.length && !compiled.canvas) return { by: 'dom', labels: [...new Set(dom)] };
    const rows = await readOcr(image ?? await capture());
    return { by: rows.length ? 'dom+ocr' : 'dom', labels: [...new Set([...dom, ...rows.map(r => r.text)])], boxes: rows };
  }

  async function verify(check, before, after) {
    if (check?.text) {
      const expected = normalized(check.text);
      const text = await page.evaluate(() => [document.body.innerText,
        document.activeElement?.matches('textarea, input[type=text]') ? document.activeElement.value : ''].join('\n'));
      if (normalized(text).includes(expected)) return { pass: true, by: 'dom', text: check.text };
      const lines = (await readOcr(after)).map(row => normalized(row.text));
      return { pass: lines.some(line => line.includes(expected)), by: 'ocr', text: check.text };
    }
    if (check?.url) return { pass: page.url() === check.url, by: 'url', url: page.url() };
    if (check?.region && (!Array.isArray(check.region) || check.region.length !== 4 || !finite(...check.region) ||
      check.region[0] < 0 || check.region[1] < 0 || check.region[2] <= 0 || check.region[3] <= 0 ||
      check.region[0] + check.region[2] > viewport.width || check.region[1] + check.region[3] > viewport.height)) {
      throw Error('Visual check region outside the viewport');
    }
    if (check?.minChange !== undefined && (!finite(check.minChange) || check.minChange <= 0 || check.minChange > 1)) {
      throw Error('Visual change threshold must be greater than zero and at most one');
    }
    const change = await compare(before, after, check?.region);
    return { pass: change >= (check?.minChange ?? 0.008), by: 'pixels', change };
  }

  async function input(intent, origin) {
    const { op, target } = intent;
    if (op === 'click' || op === 'drag' || op === 'wheel' || op === 'pinch') {
      const start = origin ?? (target ? await ground(target) : intent.at ?? center);
      if (!inside(start)) throw Error('Point outside the viewport');
      const at = { x: start.x, y: start.y };
      await tab.checkPoint(at.x, at.y, { navigation: op === 'click' });
      await mouse('mouseMoved', at);
      if (op === 'click') {
        const count = intent.count ?? 1;
        if (![1, 2].includes(count)) throw Error('Click count must be one or two');
        for (let clickCount = 1; clickCount <= count; clickCount++) {
          await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount });
          await mouse('mouseReleased', at, { button: 'left', buttons: 0, clickCount });
        }
      }
      if (op === 'drag') {
        const { dx, dy } = intent;
        const end = { x: at.x + dx, y: at.y + dy };
        if (!inside(end)) throw Error('Drag ends outside the viewport');
        await tab.checkPoint(end.x, end.y);
        await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 });
        let cursor = at;
        try {
          for (let step = 1; step <= 12; step++) {
            cursor = { x: at.x + dx * step / 12, y: at.y + dy * step / 12 };
            await mouse('mouseMoved', cursor, { button: 'left', buttons: 1 });
            await wait(13);
          }
        } finally { await mouse('mouseReleased', cursor, { button: 'left', buttons: 0, clickCount: 1 }); }
      }
      if (op === 'wheel') {
        if (!finite(intent.dx ?? 0, intent.dy) || Math.abs(intent.dy) > 2000 || Math.abs(intent.dx ?? 0) > 2000) throw Error('Invalid wheel delta');
        await mouse('mouseWheel', at, { deltaX: intent.dx ?? 0, deltaY: intent.dy });
      }
      if (op === 'pinch') {
        if (!finite(intent.scale) || intent.scale < 0.25 || intent.scale > 4) throw Error('Invalid pinch scale');
        await cdp.send('Input.synthesizePinchGesture', { ...at, scaleFactor: intent.scale, gestureSourceType: 'touch' });
      }
      return { ...at, by: start.by ?? 'coordinates', provider: start.provider, model: start.model, reason: start.reason };
    }

    if (op !== 'key' && op !== 'text') throw Error('Unknown vision operation');
    await tab.healthy();
    const form = await page.evaluate(() => Boolean(document.activeElement?.form || document.activeElement?.closest('form')));
    if (form) throw Error('Form input is blocked');
    if (op === 'text') {
      if (typeof intent.text !== 'string' || !intent.text.trim() || intent.text.length > 500) throw Error('Invalid input text');
      await cdp.send('Input.insertText', { text: intent.text });
      return;
    }
    const letter = typeof intent.key === 'string' && /^[a-z0-9]$/i.test(intent.key) && intent.key;
    const spec = shortcuts.get(intent.key) ?? (letter && [letter, (/[0-9]/.test(letter) ? 'Digit' : 'Key') + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0)]);
    if (!spec || !Number.isInteger(intent.modifiers ?? 0) || (intent.modifiers ?? 0) < 0 || (intent.modifiers ?? 0) > 15) throw Error('Unsupported key');
    const [key, code, windowsVirtualKeyCode] = spec;
    const args = { key, code, windowsVirtualKeyCode, modifiers: intent.modifiers ?? 0 };
    const text = !args.modifiers && key.length === 1 ? key : undefined;
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...args, text });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...args });
  }

  async function perform(intent, origin) {
    const before = await capture();
    const calls = modelCalls;
    const start = performance.now();
    let action;
    const { op } = intent;
    if (op === 'flyTo') {
      const url = placeUrl(page.url(), intent.place);
      action = { by: 'url', expected: url, url: await tab.open(url) };
    } else if (op === 'zoom') {
      if (!finite(intent.level) || intent.level < 0 || intent.level > 22) throw Error('Map zoom level must be between 0 and 22');
      const state = observeMap(page.url());
      if (!state) throw Error('Map URL does not expose the current center and zoom');
      const url = mapUrl(page.url(), { ...state, zoom: intent.level });
      action = { by: 'url', expected: url, url: await tab.open(url) };
    } else if (op === 'pan') {
      if (!finite(intent.dx, intent.dy) || Math.abs(intent.dx) > viewport.width || Math.abs(intent.dy) > viewport.height) {
        throw Error('Pan delta must fit the viewport');
      }
      const url = !intent.at && !intent.target && pannedMapUrl(page.url(), intent.dx, intent.dy);
      action = url ? { by: 'url', expected: url, url: await tab.open(url) } : await input({ ...intent, op: 'drag' });
    } else if (op === 'readVisibleLabels') {
      const check = intent.check ? await verify(intent.check, before, before) : undefined;
      return { op, ...await labels(before), check, modelCalls: 0, ms: Math.round(performance.now() - start),
        receipt: await evidence?.({ before, op, check }) };
    } else action = await (tab.act ? tab.act(() => input(intent, origin)) : input(intent, origin));
    await settle();
    const after = await capture();
    const check = await verify(intent.check ?? (action?.by === 'url' ? { url: action.expected } : undefined), before, after);
    const receipt = await evidence?.({ before, after, op, check });
    return { op, action, check, unchanged: digest(before) === digest(after),
      ms: Math.round(performance.now() - start), modelCalls: modelCalls - calls, receipt };
  }

  function validateSteps(steps) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 50 ||
      steps.some(step => !step?.check || !(step.check.text || step.check.url || step.check.region) ||
        step.offset && (!Array.isArray(step.offset) || step.offset.length !== 2 || !finite(...step.offset)))) {
      throw Error('Each skill step needs a text, URL or visual region check and valid offsets');
    }
  }

  async function checkedAction(intent, located, target, offset = [0, 0]) {
    const result = await perform(intent, located);
    if (!fallback || !tab.publicRead || intent.op !== 'click' || !intent.check || !target ||
        result.check.pass || !result.unchanged || result.action.provider !== 'local') return result;
    const point = await ground(target, { useFallback: true });
    return perform(intent, { ...point, x: point.x + offset[0], y: point.y + offset[1] });
  }

  async function runSkill(skill, replay) {
    validateSteps(skill.steps);
    if (replay && (skill.viewport.width !== viewport.width || skill.viewport.height !== viewport.height)) throw Error('Skill viewport changed');
    const started = performance.now();
    const calls = modelCalls;
    await tab.open(skill.url);
    await ready?.();
    const completed = [];
    for (const step of skill.steps) {
      const stepCalls = modelCalls;
      const stepStart = performance.now();
      const { anchor, offset = [0, 0], ...intent } = step;
      let located;
      if (anchor) {
        located = await ground(anchor, { useOcr: replay });
        located = { ...located, x: located.x + offset[0], y: located.y + offset[1] };
      }
      let result = await checkedAction(intent, located, anchor ?? intent.target, offset);
      // Only retry a failed check if the action left the original pixels in place.
      if (replay && anchor && located?.by !== 'model' && !result.check.pass && result.unchanged) {
        const verified = await ground(anchor, { forceModel: true });
        result = await checkedAction(intent, { ...verified, x: verified.x + offset[0], y: verified.y + offset[1] }, anchor, offset);
      }
      result.modelCalls = modelCalls - stepCalls;
      result.ms = Math.round(performance.now() - stepStart);
      completed.push(result);
      if (!result.check.pass) break;
    }
    return { pass: completed.length === skill.steps.length && completed.every(step => step.check.pass),
      steps: completed, ms: Math.round(performance.now() - started), modelCalls: modelCalls - calls };
  }

  return { compile: () => serial(compile), capture: () => serial(capture),
    open: url => serial(() => tab.open(url)), resolve: target => serial(() => ground(target)),
    point: (target, options) => serial(() => ground(target, options)),
    act: intent => serial(async () => {
      const calls = modelCalls;
      const result = await checkedAction(intent, undefined, intent.target);
      return { ...result, modelCalls: modelCalls - calls };
    }),
    learn: (url, steps, path) => serial(async () => {
      const skill = { version: 1, url: new URL(url).href, viewport, steps };
      const result = await runSkill(skill, false);
      if (result.pass) {
        const temp = path + '.' + randomUUID() + '.tmp';
        try { await writeFile(temp, JSON.stringify(skill, null, 2) + '\n', { mode: 0o600 }); await rename(temp, path); }
        finally { await rm(temp, { force: true }); }
      }
      return result;
    }),
    replay: path => serial(async () => {
      const skill = JSON.parse(await readFile(path, 'utf8'));
      if (skill.version !== 1) throw Error('Unknown vision skill version');
      return runSkill(skill, true);
    }) };
}
