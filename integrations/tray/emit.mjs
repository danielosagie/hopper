import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launch } from '../../server/browser-adapter.mjs';
import { fixturePicker } from './fixture-picker.mjs';
import { bindingFields } from '../../src/bind.mjs';
import { infer } from '../../src/infer.mjs';
import { clickFenceSource } from '../../src/guard.mjs';
import { readUrl } from '../../src/navigation-guard.mjs';
import { observeSessions } from '../../src/observe.mjs';
import { robotsAdmission } from '../../src/robots.mjs';
import { clock, swapReady } from '../../src/timing.mjs';
import { fencedHeaders } from '../../extension/browser-policy.js';

const facebook = 'https://www.facebook.com/marketplace/create/item';
const market = 'div[role=form][aria-label="Marketplace"]';
const photoSelector = 'input[type="file"][accept="image/*,image/heif,image/heic"][multiple]';
const selected = ' div.xjyslct.xjbqb8w span.x6ikm8r.x10wlt62';
const facebookReadBack = {
  title: 'input[type="text"][aria-required="true"]:not([autocomplete])',
  price: 'input[type="text"][aria-required="true"][autocomplete="off"]',
  description: 'textarea',
  category: 'label[role="combobox"][aria-labelledby]:not([aria-haspopup])' + selected,
  condition: 'label[role="combobox"][aria-haspopup="listbox"][aria-required="true"]' + selected,
  sku: 'input[type="text"][aria-describedby]:not([aria-required])',
  photoPaths: photoSelector,
};
const listingKeys = ['title', 'price', 'description', 'category', 'condition', 'sku', 'photoPaths'];
const exact = (role, name) => 'page.getByRole(' + JSON.stringify(role) + ', { name: ' + JSON.stringify(name) + ', exact: true })';
const css = selector => 'page.locator(' + JSON.stringify(selector) + ')';
const readMeta = page => page.locator('meta[name="fc-tray-entry"]').evaluateAll(tags =>
  tags.length === 1 ? tags[0].getAttribute('content') : null);

function validateItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Provide a listing item object.');
  for (const [key, value] of Object.entries(item)) {
    if (!/^[a-z][a-zA-Z0-9_]{0,79}$/.test(key)) throw Error('Invalid tray parameter name ' + key);
    const namedListingField = listingKeys.includes(key);
    const valid = key === 'photoPaths'
      ? Array.isArray(value) && value.length > 0 && value.every(path => typeof path === 'string' && path.trim())
      : typeof value === 'string' && value.trim() ||
        (key === 'price' || !namedListingField) && Number.isFinite(value) ||
        !namedListingField && typeof value === 'boolean';
    if (!valid) throw Error('Invalid listing value for ' + key);
  }
  for (const key of ['title', 'price', 'description']) {
    if (!Object.hasOwn(item, key)) throw Error('The item is missing ' + key);
  }
}

function requireOne(matches, label) {
  if (matches.length !== 1) throw Error('Expected one ' + label + ', found ' + matches.length);
  return matches[0];
}

async function uniqueSelector(page, selectors, label) {
  for (const selector of selectors) {
    if (await page.locator(selector).count() === 1) return selector;
  }
  throw Error('No unique read-back selector for ' + label);
}

function stableSelectors(field) {
  const { tag, attrs } = field.node;
  return ['data-testid', 'data-test', 'name', 'id', 'accept'].flatMap(key => {
    const value = attrs[key];
    if (!value || /^_r_|^:|^react-|^radix-|^data-anorha-id/i.test(value) || /[\r\n\\]/.test(value)) return [];
    return [tag + '[' + key + '=' + JSON.stringify(value) + ']'];
  });
}

async function pickFacebook(page, picker, opener, role, value, key) {
  const trigger = page.getByRole('combobox', { name: opener, exact: true });
  const popup = key === 'category' ? page.getByRole('dialog', { name: 'Dropdown menu', exact: true }) :
    page.getByRole('listbox', { name: opener, exact: true });
  if (await trigger.count() !== 1 || await trigger.getAttribute('aria-expanded') !== 'false' || await popup.count()) {
    throw Error('Expected a closed ' + opener + ' control.');
  }
  await picker.click(trigger, opener + ' opener');
  const names = key === 'category' ? [value + ' Shipping available', value] : [value];
  const rows = names.map(name => popup.getByRole(role, { name, exact: true }));
  await picker.settle(rows.reduce((either, row) => either.or(row)), opener + ' choice');
  const matches = [];
  for (const name of names) {
    if (await popup.getByRole(role, { name, exact: true }).count() === 1) matches.push(name);
  }
  const name = requireOne(matches, opener + ' choice');
  if (await page.getByRole(role, { name, exact: true }).count() !== 1) throw Error('Could not resolve ' + opener + ' choice.');
  await picker.dispatch(popup.getByRole(role, { name, exact: true }), opener + ' choice');
  await picker.settle(page.getByRole('combobox', { name: opener, exact: true, expanded: false }), opener + ' close');
  const nameExpression = name === value ? 'item.' + key : '${item.' + key + '} Shipping available';
  const argument = name === value ? nameExpression : '`' + nameExpression + '`';
  return [exact('combobox', opener) + '.click()', 'page.getByRole(' + JSON.stringify(role) +
    ', { name: ' + argument + ', exact: true }).click()'];
}

async function compile(page, cdp, item, entryUrl, site, signal, onStage) {
  const isFacebook = entryUrl === facebook;
  const registry = new Map();
  const data = Object.fromEntries(listingKeys.filter(key => key !== 'photoPaths' && Object.hasOwn(item, key))
    .map(key => [key, item[key]]));
  async function snapshot() {
    const observed = await observeSessions([cdp], false);
    const controls = infer(observed, registry);
    return { controls, bound: bindingFields({ family: 'public' }, controls, observed.nodes, data).fields };
  }
  onStage('observe listing controls');
  const first = await snapshot();
  const picker = isFacebook ? await fixturePicker(page, signal, onStage) : undefined;
  const fields = [];
  const params = {};
  const valueKinds = {};
  const steps = [];
  const source = ['export default async function createListing({ page, item }) {'];
  const notes = [];
  const disclosure = isFacebook && first.controls.find(control =>
    control.label.startsWith('More details ') && control.kind === 'button' && !control.expanded);
  function step(id, label, lines) {
    const fromLine = source.length + 1;
    source.push(...lines.map(line => '  ' + line + (line.endsWith('}') || line.endsWith('{') ? '' : ';')));
    steps.push({ id, label, fromLine, toLine: source.length });
  }
  const notOnForm = Object.keys(item).filter(key => !listingKeys.includes(key));
  for (const key of listingKeys.filter(key => Object.hasOwn(item, key))) {
    signal?.throwIfAborted();
    onStage('compile field ' + key);
    let current = key === 'sku' ? await snapshot() : first;
    if (key === 'sku' && disclosure && !current.bound.some(control => control.rule === key)) {
      await picker.click(page.getByRole('button', { name: disclosure.label, exact: true, expanded: false }), 'More details');
      current = await snapshot();
    }
    const field = key === 'photoPaths'
      ? requireOne(current.controls.filter(control => control.kind === 'file' && !control.popup &&
        (control.node.attrs.accept ?? '').includes('image/')), 'image upload')
      : requireOne(current.bound.filter(control => control.rule === key), 'control bound to ' + key);
    const name = field.label;
    const kind = key === 'price' ? 'price' : key === 'photoPaths' ? 'media' : 'text';
    const selectors = isFacebook && facebookReadBack[key] ? [market + ' ' + facebookReadBack[key]] : stableSelectors(field);
    let read = 'value';
    let lines;
    if (kind === 'media') {
      read = 'file-count';
      lines = [css(await uniqueSelector(page, selectors, key)) + '.setInputFiles(item.' + key + ')'];
    } else if (field.kind === 'text' && ['input', 'textarea'].includes(field.node.tag)) {
      const role = field.node.attrs.type === 'number' ? 'spinbutton' : 'textbox';
      if (await page.getByRole(role, { name, exact: true }).count() !== 1) throw Error('No unique ' + role + ' for ' + key);
      if (kind === 'price') valueKinds[name] = 'price';
      lines = [exact(role, name) + '.fill(item.' + key + ')'];
    } else if (field.kind === 'dropdown' && field.node.tag === 'select') {
      read = 'selected-text';
      if (field.options.filter(option => option === item[key]).length !== 1) throw Error('No unique option for ' + key);
      lines = [css(await uniqueSelector(page, selectors, key)) + '.selectOption(item.' + key + ')'];
    } else if (isFacebook && field.kind === 'dropdown' && ['category', 'condition'].includes(key)) {
      read = 'text';
      lines = await pickFacebook(page, picker, name, key === 'category' ? 'button' : 'option', String(item[key]), key);
    } else {
      throw Error('Unsupported listing control for ' + key);
    }
    const selector = await uniqueSelector(page, selectors, key);
    if (read === 'text' && (await page.locator(selector).textContent())?.trim() !== item[key]) {
      throw Error('Selected value did not read back for ' + key);
    }
    if (key === 'sku' && disclosure) {
      const locator = exact('button', disclosure.label).replace('exact: true', 'exact: true, expanded: false');
      lines.unshift('const details = ' + locator, 'if (await details.isVisible()) {', '  await details.click()', '}');
    }
    params[key] = { type: kind === 'media' ? 'strings' : 'string', required: true };
    fields.push({ field: key, param: key, kind, readBack: { selector, read } });
    step(key.toLowerCase(), (kind === 'media' ? 'Attach ' : read === 'value' ? 'Fill ' : 'Choose ') + name, lines.map(line =>
      /^(?:const |if |\s|})/.test(line) ? line : 'await ' + line));
  }
  onStage('resolve dry boundary');
  const boundaryName = isFacebook ? 'Next' : requireOne(first.controls.filter(control =>
    control.kind === 'button' && control.commit && /^(?:post|publish|list)(?: (?:this )?(?:item|listing))?$/i.test(control.label)), 'listing boundary').label;
  const boundary = page.getByRole('button', { name: boundaryName, exact: true });
  const count = await boundary.count();
  if (!count || !isFacebook && count !== 1) throw Error('Could not resolve the listing boundary.');
  // The tray interpreter owns the dry boundary. The compiler never clicks it.
  step('stop', 'Stop at ' + boundaryName, ['await ' + exact('button', boundaryName) + (count > 1 ? '.first()' : '') + '.click()']);
  const definition = { version: 1, site, task: 'post', label: 'Post a listing', capability: 'create_listing',
    entryUrl, params, commitControl: { role: 'button', name: boundaryName }, continuations: [], notOnForm, valueKinds, fields, steps, notes };
  return { definition, source: source.concat('}', '').join('\n') };
}

export async function emitTray(input, item, directory = process.cwd(),
  { signal, openBrowser = launch, closeBrowser = true, onStage = () => {} } = {}) {
  validateItem(item);
  onStage('check swap availability');
  const resources = await swapReady(signal);
  const stop = clock();
  const urlInput = /^https?:\/\//i.test(input);
  onStage('read emitter input');
  const html = urlInput ? undefined : await readFile(input, { encoding: 'utf8', signal });
  const url = urlInput ? readUrl(input) : new URL('http://127.0.0.1/tray-fixture');
  if (!url) throw Error('Provide a public HTTP or HTTPS form URL or a captured HTML fixture.');
  if (urlInput && (url.hostname === 'facebook.com' || url.hostname.endsWith('.facebook.com'))) {
    throw Error('For Facebook Marketplace, compile a captured fixture and use the tray for live dry verification.');
  }
  const documentUrl = url.href.split('#')[0];
  const admit = robotsAdmission();
  if (urlInput) await admit(url.href);
  onStage('launch isolated Chromium');
  const browser = await openBrowser();
  let context;
  try {
    signal?.throwIfAborted();
    onStage('set up emitter browser context');
    context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.addInitScript(clickFenceSource());
    const page = await context.newPage();
    let frozen = false;
    await context.route('**/*', async route => {
      const request = route.request();
      const destination = readUrl(request.url());
      if (html !== undefined && destination?.href === url.href && request.isNavigationRequest() && request.method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      }
      if (html === undefined && !frozen && destination?.origin === url.origin && request.method() === 'GET' &&
          (!request.isNavigationRequest() || request.url() === documentUrl)) {
        try {
          await admit(request.url());
          if (frozen) return route.abort();
          const response = await route.fetch({ maxRedirects: 0, timeout: 10000 });
          try {
            if (response.status() >= 300 && response.status() < 400) return await route.abort();
            const headers = Object.fromEntries(fencedHeaders(
              await response.headersArray(), request.isNavigationRequest(), true).map(({ name, value }) => [name, value]));
            return await route.fulfill({ response, headers });
          } finally {
            await response.dispose();
          }
        } catch {
          return route.abort();
        }
      }
      return route.abort();
    });
    onStage('load saved form');
    const navigationTimeoutMs = 30_000;
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs }).catch(error => {
      if (error.name === 'TimeoutError') throw new Error(`FC_NAVIGATION_TIMEOUT: load listing form exceeded ${navigationTimeoutMs} ms.`, { cause: error });
      throw error;
    });
    frozen = true;
    if (!response?.ok() || page.url() !== url.href) throw Error('Could not open the listing form.');
    if (await page.locator('input[type=password],#challenge-form').count()) throw Error('The listing form requires an account or challenge.');
    const marker = html !== undefined && await page.locator(market).count() === 1;
    const entryUrl = html !== undefined ? await readMeta(page) ?? (marker ? facebook : null) : url.href;
    const entry = entryUrl === facebook ? new URL(facebook) : readUrl(entryUrl);
    if (!entry) throw Error('Set the fixture meta tag fc-tray-entry to the captured form URL.');
    const hostId = entry.hostname.replace(/^www\./, '').replace(/[^a-z0-9-]+/g, '_');
    const site = entry.href === facebook ? 'facebook_marketplace' :
      (/^[a-z]/.test(hostId) ? hostId : 'site_' + hostId).slice(0, 80);
    const task = await compile(page, await context.newCDPSession(page), item, entry.href, site, signal, onStage);
    onStage('write emitted task');
    signal?.throwIfAborted();
    await writeFile(join(directory, 'post.ts'), task.source, { signal });
    await writeFile(join(directory, 'post.json'), JSON.stringify(task.definition, null, 2) + '\n', { signal });
    return { site, fields: task.definition.fields.map(field => field.field), timing: { ...stop(), ...resources } };
  } finally {
    if (closeBrowser) await browser.close();
    else if (!signal?.aborted) await context?.close();
  }
}
