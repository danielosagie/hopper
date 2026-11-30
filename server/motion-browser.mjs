import { createHash } from 'node:crypto';

const endpoint = 'http://127.0.0.1:19426/';
const viewport = { width: 800, height: 600 };

function browserMonitor() {
  const normal = value => value?.replace(/\s+/g, ' ').trim() ?? '';
  const selector = 'button,input,select,textarea,a[href],video,canvas,[role],[aria-label],[tabindex]';
  const protectedSelector = 'iframe,frame,object,embed,input[type=file],input[type=password],[data-sitekey],a[href]';
  const inView = r => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
    r.left < innerWidth && r.top < innerHeight;
  function visible(el) {
    if (!el.isConnected || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const rect = el.getBoundingClientRect();
    if (!inView(rect)) return false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (['hidden', 'clip', 'scroll', 'auto'].includes(getComputedStyle(p).overflowY)) {
        const clip = p.getBoundingClientRect();
        if (rect.bottom <= clip.top || rect.top >= clip.bottom || rect.left >= clip.right || rect.right <= clip.left) return false;
      }
    }
    return true;
  }
  const name = el => normal(el.getAttribute('aria-label') ||
    [...(el.labels ?? [])].map(item => item.innerText).join(' ') ||
    el.getAttribute('title') || el.innerText || el.getAttribute('alt') || el.getAttribute('placeholder') || el.value);
  const elements = () => [...document.querySelectorAll(selector)].filter(visible);
  function allText() {
    const matches = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walk.nextNode()); ) {
      const text = normal(node.data);
      const parent = node.parentElement;
      if (text && parent && !parent.closest('script,style') && visible(parent)) matches.push(text);
      if (matches.length >= 160) break;
    }
    return matches;
  }
  function matching(target) {
    const query = normal(target).toLowerCase();
    const rows = elements().map(el => [el, name(el).toLowerCase()]);
    const exact = rows.filter(([, value]) => value === query).map(([el]) => el);
    const candidates = exact.length ? exact : rows.filter(([, value]) => value.includes(query)).map(([el]) => el);
    const actionable = candidates.filter(el => el.matches('button,input,select,textarea,a[href],[role=button],[role=menuitem],[role=option],[role=slider]'));
    return actionable.length ? actionable : candidates;
  }
  function position(el) {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    return { x: (left + Math.min(innerWidth, rect.right)) / 2, y: (top + Math.min(innerHeight, rect.bottom)) / 2 };
  }
  const disabled = el => Boolean(el.closest(':disabled,[inert],[aria-disabled="true"]'));
  function condition(rule) {
    const rows = matching(rule.target);
    const el = rows.length === 1 ? rows[0] : undefined;
    const text = ['hidden', 'text', 'count'].includes(rule.state) ? allText() : [];
    const texts = text.filter(line => line.toLowerCase().includes(normal(rule.target).toLowerCase()));
    const count = Math.max(rows.length, texts.length);
    const pass = rule.state === 'enabled' ? Boolean(el && !disabled(el)) :
      rule.state === 'visible' ? Boolean(el) : rule.state === 'hidden' ? count === 0 :
        rule.state === 'count' ? count >= rule.min : texts.length > 0;
    return { pass, count, point: position(el), ...(texts[0] && { text: texts[0] }) };
  }
  const watches = new Map();
  const buffer = [];
  let watchingFrames = false;
  function collect() {
    if (!watches.size) return;
    const texts = allText();
    for (const item of watches.values()) {
      const query = item.target.toLowerCase();
      const text = texts.filter(line => line.toLowerCase().includes(query)).join(' ').slice(0, 260) ||
        matching(item.target).map(name).join(' ').slice(0, 260);
      if ((item.event === 'appears' && text && text !== item.last) || (item.event === 'disappears' && item.last && !text)) {
        buffer.push({ event: item.event, target: item.target, text: text || item.last, at: performance.now() });
        if (buffer.length > 40) buffer.shift();
      }
      item.last = text;
    }
  }
  let region;
  let count = 0;
  let last = performance.now();
  function grow(el) {
    if (!el || el === document.body || el === document.documentElement || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    if (!inView(r)) return;
    const expand = { left: Math.floor(Math.max(0, r.left - 5)), top: Math.floor(Math.max(0, r.top - 5)),
      right: Math.ceil(Math.min(innerWidth, r.right + 5)), bottom: Math.ceil(Math.min(innerHeight, r.bottom + 5)) };
    region = region ? {
      left: Math.min(region.left, expand.left), top: Math.min(region.top, expand.top),
      right: Math.max(region.right, expand.right), bottom: Math.max(region.bottom, expand.bottom),
    } : expand;
  }
  let settling = false;
  let observer;
  function monitor() {
    observer ??= new MutationObserver(records => {
      if (settling) {
        count += records.length;
        last = performance.now();
        for (const row of records) {
          grow(row.target.nodeType === Node.ELEMENT_NODE ? row.target : row.target.parentElement);
          for (const node of row.addedNodes) grow(node);
          if (row.removedNodes.length && row.target === document.body) region = undefined;
        }
      }
      collect();
    });
    observer.observe(document.documentElement, { childList: true, attributes: true, characterData: true, subtree: true });
  }
  function frame(maxMs = 1500) {
    return new Promise(resolve => {
      const handle = requestAnimationFrame(now => { clearTimeout(timer); resolve(now); });
      const timer = setTimeout(() => { cancelAnimationFrame(handle); resolve(null); }, maxMs);
    });
  }
  return {
    observe() {
      return {
        at: performance.now(),
        text: allText().join('\n').slice(0, 2400),
        controls: elements().slice(0, 65).map(el => {
          const point = position(el);
          const role = el.getAttribute('role') || el.localName;
          return { label: name(el), role, x: Math.round(point.x), y: Math.round(point.y),
            ...(disabled(el) && { disabled: true }),
            ...(el.matches('input:not([type=password],[type=file]),select,textarea') && { value: el.value }),
            ...(el.scrollHeight > el.clientHeight + 5 && { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, height: el.clientHeight }),
          };
        }),
      };
    },
    point(target) {
      const seen = condition({ state: 'enabled', target });
      return seen.pass ? seen.point : null;
    },
    async condition({ rule, maxMs, events }) {
      if (!events) {
        await frame(maxMs);
        return condition(rule);
      }
      return new Promise(resolve => {
        const complete = seen => {
          observer.disconnect();
          cancelAnimationFrame(handle);
          clearTimeout(timer);
          resolve(seen);
        };
        const observer = new MutationObserver(() => {
          const seen = condition(rule);
          if (seen.pass) complete(seen);
        });
        const handle = requestAnimationFrame(() => complete(condition(rule)));
        const timer = setTimeout(() => complete(condition(rule)), maxMs);
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      });
    },
    frame,
    cadence(samples) {
      return new Promise(resolve => {
        const timestamps = [];
        const next = now => {
          timestamps.push(now);
          if (timestamps.length > samples) resolve(timestamps.slice(1).map((value, index) => value - timestamps[index]));
          else requestAnimationFrame(next);
        };
        requestAnimationFrame(next);
      });
    },
    watch(rule) {
      monitor();
      watches.set(rule.event + '\n' + rule.target.toLowerCase(), { ...rule, last: '' });
      collect();
      if (!watchingFrames) {
        watchingFrames = true;
        const loop = () => { collect(); requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      }
    },
    drain() { return buffer.splice(0); },
    beginAction(target) {
      settling = true;
      monitor();
      region = undefined;
      count = 0;
      last = performance.now();
      if (typeof target === 'string') grow(matching(target)[0]);
      else if (target) grow(document.elementFromPoint(target.x, target.y));
    },
    mutations() {
      return { count, quietMs: performance.now() - last, region: region &&
        { x: region.left, y: region.top, width: region.right - region.left, height: region.bottom - region.top, scale: 1 } };
    },
    animations() { return document.getAnimations().filter(animation => animation.pending || animation.playState === 'running').length; },
    admitted({ x, y }) {
      const hit = document.elementFromPoint(x, y);
      return Boolean(hit && !hit.closest(protectedSelector));
    },
    keyAdmitted() { return !document.activeElement?.closest(protectedSelector); },
  };
}

function fingerprint(data) {
  return createHash('sha256').update(data).digest('hex');
}

// This port uses a throwaway browser context. Its entire HTTP namespace is
// fulfilled locally and only the fixture and its delayed GET can resolve.
export async function motionBrowser(browser, { task, seed, recordVideo }) {
  const context = await browser.newContext({
    viewport, serviceWorkers: 'block', acceptDownloads: false,
    ...(recordVideo && { recordVideo: { dir: recordVideo, size: viewport } }),
  });
  try {
    const page = await context.newPage();
    context.on('page', popup => { if (popup !== page) popup.close().catch(() => {}); });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin + '/' !== endpoint || request.method() !== 'GET') return route.abort();
      if (url.pathname === '/delay' && !request.isNavigationRequest()) {
        await new Promise(resolve => setTimeout(resolve, Math.min(1000, Math.max(0, Number(url.searchParams.get('ms')) || 0))));
        return route.fulfill({ body: 'ok' }).catch(() => {});
      }
      if (url.href !== endpoint || !request.isNavigationRequest() || request.frame() !== page.mainFrame()) return route.abort();
      return route.fulfill({ contentType: 'text/html', headers: {
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob: data:; img-src data: blob:; form-action 'none'; base-uri 'none'",
      }, body: '<!doctype html><meta charset="utf-8"><title>Motion task</title><style>body{font:18px system-ui,sans-serif;margin:24px;color:#17253a;background:#f6f8fd}button{font:inherit;padding:9px 14px;margin:3px;border:1px solid #6f83a1;border-radius:6px;background:#fff;color:inherit}button:disabled{opacity:.55}aside,dialog{padding:18px;background:#fff;color:inherit;border:1px solid #526884;border-radius:8px}</style>' });
    });
    const root = await context.newCDPSession(page);
    await root.send('Network.enable');
    let collecting = false;
    const requests = new Set();
    root.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (collecting && request.url.startsWith(endpoint)) requests.add(requestId);
    });
    const finish = ({ requestId }) => requests.delete(requestId);
    root.on('Network.loadingFinished', finish);
    root.on('Network.loadingFailed', finish);
    await page.goto(endpoint, { waitUntil: 'domcontentloaded' });
    const monitor = await page.evaluateHandle(browserMonitor);
    const script = String(task.setup);
    const setup = script.startsWith('setup(') ? 'function ' + script : script;
    const application = await page.evaluateHandle(`(() => {
      const marks = [];
      const result = (${setup})(${JSON.stringify(seed)}, (event, name) => marks.push({event, name, at:performance.now()}));
      return { result, marks };
    })()`);
    const notes = [];
    const call = (method, value) => monitor.evaluate((browser, { method, value }) => browser[method](value), { method, value });
    let pointer = { x: 1, y: 1 };
    async function admitted(at) {
      return at && at.x >= 0 && at.y >= 0 && at.x < viewport.width && at.y < viewport.height && await call('admitted', at);
    }
    async function move(at) {
      if (!await admitted(at)) throw Error('Pointer target is outside the task or protected.');
      await page.mouse.move(at.x, at.y);
      pointer = at;
    }
    const video = page.video();
    return {
      start: () => application.evaluate(app => app.result.start?.()),
      observe: () => call('observe'),
      point: label => call('point', label),
      condition: (rule, maxMs = 1500, events = false) => call('condition', { rule, maxMs, events }),
      frame: () => call('frame'),
      cadence: size => call('cadence', size),
      watch: rule => call('watch', rule),
      drain: () => call('drain'),
      async beginAction(at) {
        requests.clear();
        collecting = true;
        await call('beginAction', at);
      },
      mutations: () => call('mutations'),
      animations: () => call('animations'),
      pending: () => requests.size,
      async pixels(clip) {
        const { data } = await root.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...(clip && { clip }) });
        return fingerprint(data);
      },
      async input({ op, target, to, dy, key, paced, toLabel }) {
        if (op === 'press') {
          if (!await call('keyAdmitted')) throw Error('Protected keyboard target.');
          return page.keyboard.press(key);
        }
        if (op === 'scroll') {
          if (target) await move(target);
          if (!await admitted(pointer)) throw Error('Protected scroll target.');
          return page.mouse.wheel(0, dy);
        }
        await move(target);
        if (op === 'click') {
          if (!await admitted(target)) throw Error('Protected click target.');
          await page.mouse.click(target.x, target.y);
        }
        if (op === 'drag') {
          if (!await admitted(to)) throw Error('Protected drag destination.');
          await page.mouse.down();
          try {
            for (let i = 1; i <= 10; i++) {
              if (toLabel) {
                const seen = await call('condition', { rule: { state: 'visible', target: toLabel }, maxMs: 1500 });
                if (!seen.point) throw Error('Drag destination disappeared.');
                to = seen.point;
              } else if (paced) await call('frame');
              await move({ x: target.x + (to.x - target.x) * i / 10, y: target.y + (to.y - target.y) * i / 10 });
            }
          } finally {
            await page.mouse.up();
          }
        }
      },
      answer(value) { notes.push(value); },
      check: () => application.evaluate((app, answers) => ({ success: Boolean(app.result.check(answers)), marks: app.marks }), notes),
      async close() {
        await context.close();
        return video?.path();
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
