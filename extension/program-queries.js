// Pair the rendered Playwright match with the node used by Hopper's typed actions.
// Keep the shadow boundaries in the path and reject any non-unique pair.
export function locatorPaths(elements, limit = 8) {
  return (Array.isArray(elements) ? elements.slice(0, limit) : [elements]).map(element => {
    const path = [];
    for (let node = element; node; ) {
      const parent = node.parentNode;
      path.push(node.localName + ':' + Array.prototype.indexOf.call(parent.children, node));
      if (parent instanceof ShadowRoot) path.push('#shadow');
      node = parent instanceof ShadowRoot ? parent.host : node.parentElement;
    }
    return path.reverse().join('/');
  });
}

export const cssPaths = `function(selector) {
  const matches = this.querySelectorAll(selector);
  if (matches.length > 4096) throw Error('Narrow the CSS selector to 4096 elements or fewer.');
  return (${locatorPaths})(Array.from(matches), matches.length);
}`;

export function inputValue() {
  if (this.matches('input[type=password],input[type=file],input[type=hidden]')) throw Error('Protected field');
  if (typeof this.value !== 'string') throw Error('Select a form field');
  return this.value.slice(0, 2000);
}

export function clickPoint() {
  if (!this.isConnected) throw Error('Target is unavailable');
  if (window.top !== window) throw Error('Use a typed edit inside the attached iframe.');
  this.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rect = this.getBoundingClientRect();
  const hit = this.getRootNode().elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  if (hit && (hit === this || this.contains(hit))) return null;
  return (hit?.getAttribute('aria-label') || hit?.innerText || hit?.localName || 'viewport').trim().slice(0, 80);
}

export function quietPage({ quietMs, timeoutMs }) {
  return new Promise(resolve => {
    let last = performance.now();
    let frames = 0;
    let frame;
    let mutations = 0;
    const observer = new MutationObserver(records => {
      last = performance.now();
      mutations += records.length;
      frames = 0;
    });
    const animations = () => document.getAnimations().filter(animation =>
      animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime)).length;
    const done = settled => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      resolve({ settled, mutations, animations: animations() });
    };
    const tick = () => {
      if (!animations() && ++frames >= 2 && performance.now() - last >= quietMs) done(true);
      else frame = requestAnimationFrame(tick);
    };
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    const timer = setTimeout(() => done(false), timeoutMs);
    frame = requestAnimationFrame(tick);
  });
}
