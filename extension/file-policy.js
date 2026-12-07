export const maxUploadBytes = 20 * 1024 * 1024;

export const validUploadName = name => typeof name === 'string' &&
  /^[^./\\\x00-\x1f\x7f][^/\\\x00-\x1f\x7f]{0,179}$/u.test(name);

export function uploadMime(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
    pdf: 'application/pdf', txt: 'text/plain', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  return Object.hasOwn(types, extension) ? types[extension] : '';
}

// Use a browser-owned File so that the two processes need no shared filesystem.
export function attachFile(name, type, encoded, maxBytes) {
  const binary = atob(encoded);
  if (!binary.length || binary.length > maxBytes) throw Error('Select a nonempty file of up to 20 MiB.');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], name, { type }));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files').set.call(this, transfer.files);
  for (const event of ['input', 'change']) this.dispatchEvent(new Event(event, { bubbles: true, composed: true }));
}

// Install before page scripts so a change handler cannot hide the original FileList.
export function installFileProof() {
  const byInput = new WeakMap();
  const byToken = new Map();
  let next = 0;
  const readFiles = input => [...input.files].map(({ name, size }) => ({ name, size }));
  const exact = (files, name, size) => files?.length === 1 && files[0].name === name && files[0].size === size;
  const capture = event => {
    const input = event.composedPath()[0];
    const seen = byInput.get(input);
    if (!seen) return;
    const files = readFiles(input);
    if (exact(files, seen.name, seen.size)) {
      seen.files = files;
      seen.selectionObserved = true;
    } else if (files.length) seen.files ??= files;
    seen.events.add(event.type);
    seen.sample?.();
  };
  window.addEventListener('input', capture, true);
  window.addEventListener('change', capture, true);
  const visible = node => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    node.getClientRects().length > 0;
  const pendingText = /\b(?:uploading|analy[sz]ing (?:your |the )?(?:resume|file)|processing (?:your |the )?(?:resume|file)|select a covershot)\b/i;
  const failed = /\b(?:unable|couldn.t|failed|error|retry)\b/i;
  Object.defineProperty(window, '__fcFileProof', { value: {
    arm(input, name, size) {
      const token = ++next;
      const scopes = [];
      for (let node = input.parentElement; node && scopes.length < 6 && node.tagName !== 'BODY'; node = node.parentElement) {
        if ([...node.querySelectorAll('input[type=file]')].some(other => other !== input)) break;
        scopes.push(node);
        if (node.tagName === 'FORM') break;
      }
      const scope = scopes.find(node => node.matches('.file-upload__wrapper,.field,.application-field,.application-question,.application-file,[class*=dropzone]')) ?? scopes[0];
      const container = scopes.at(-1) ?? input.parentNode;
      const seen = { input, name, size, events: new Set(), dropZone: scopes.some(node =>
        node.matches('[class*=dropzone i],[data-dropzone]') || node.querySelector('[class*=dropzone i],[data-dropzone]') ||
        [...node.querySelectorAll('button')].some(button => /\bdrop (?:or select|files?)\b/i.test(button.innerText))) };
      const evidence = connected => {
        const nodes = [connected, ...connected.querySelectorAll('label,span,p,div,li,output,[role=status],[role=progressbar],[aria-busy]')];
        return nodes.flatMap(node => {
          if (!visible(node)) return [];
          const text = node.innerText?.trim().replace(/\s+/g, ' ') || '';
          if (text.length > 260 || failed.test(text)) return [];
          const index = text.toLowerCase().indexOf(name.toLowerCase());
          const delimiter = character => character === undefined || !/[\p{L}\p{N}_.-]/u.test(character);
          if (index >= 0 && delimiter(text[index - 1]) && delimiter(text[index + name.length])) return [{ kind: 'filename', text }];
          if (/^(?:total\s+)?1\s+file\s+selected\.?$/i.test(text)) return [{ kind: 'selection-count', text }];
          if (scope?.contains(node) && (node.getAttribute('aria-busy') === 'true' ||
              node.getAttribute('role') === 'progressbar' || pendingText.test(text))) {
            return [{ kind: 'pending', text }];
          }
          return [];
        });
      };
      const baseline = new Map(scopes.map(node => [node, new Set(evidence(node).map(row => JSON.stringify(row)))]));
      const matches = files => exact(files, name, size);
      const sample = () => {
        const current = readFiles(input);
        if (current.length) seen.files ??= current;
        if (!matches(seen.files)) return;
        const after = scopes.filter(node => node.isConnected &&
          [...node.querySelectorAll('input[type=file]')].length <= 1)
          .flatMap(node => evidence(node).filter(row => !baseline.get(node).has(JSON.stringify(row))))
          .sort((a, b) => Number(b.kind === 'filename') - Number(a.kind === 'filename'))[0];
        if (after?.kind === 'filename' || after && !seen.ui) seen.ui = after;
        if (seen.ui) seen.done?.();
      };
      seen.sample = sample;
      const observer = new MutationObserver(sample);
      observer.observe(container, { subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['aria-busy', 'aria-hidden', 'hidden', 'class', 'style'] });
      input.addEventListener('input', capture, true);
      input.addEventListener('change', capture, true);
      byInput.set(input, seen);
      byToken.set(token, { seen, sample, observer, matches });
      return token;
    },
    async finish(token) {
      const { seen, sample, observer, matches } = byToken.get(token);
      try {
        sample();
        if (!seen.ui) await new Promise(resolve => {
          const timeout = setTimeout(resolve, 240);
          seen.done = () => { clearTimeout(timeout); resolve(); };
        });
        const verified = matches(seen.files) && Boolean(seen.ui);
        const held = seen.input.isConnected && matches(readFiles(seen.input));
        return { state: verified ? 'selected-not-sent' : 'unproven',
          level: verified ? 'site-shown' : held ? 'held' : undefined,
          expected: { name: seen.name, size: seen.size }, files: seen.files ?? [], ui: seen.ui,
          inputRetained: held, selectionObserved: Boolean(seen.selectionObserved),
          replaced: !seen.input.isConnected, events: [...seen.events], dropZone: seen.dropZone };
      } finally {
        observer.disconnect();
        seen.input.removeEventListener('input', capture, true);
        seen.input.removeEventListener('change', capture, true);
        byInput.delete(seen.input);
        byToken.delete(token);
      }
    },
  } });
}

export function armFile(name, bytes) { return window.__fcFileProof.arm(this, name, bytes); }
export function finishFile(id) { return window.__fcFileProof.finish(id); }
export function readFiles() { return this.isConnected ? [...this.files].map(({ name, size }) => ({ name, size })) : []; }
