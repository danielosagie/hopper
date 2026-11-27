// Install before page scripts so a change handler cannot hide the original FileList.
export function installFileProof() {
  const byInput = new WeakMap();
  const byToken = new Map();
  let next = 0;
  const readFiles = input => [...input.files].map(({ name, size }) => ({ name, size }));
  const capture = event => {
    const input = event.composedPath()[0];
    const seen = byInput.get(input);
    if (!seen) return;
    const files = readFiles(input);
    if (files.length) seen.files ??= files;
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
      const scope = input.closest('.file-upload__wrapper,.ashby-application-form-input-file,.field,.application-field,.application-question,.application-file,fieldset,section') ??
        input.parentElement?.parentElement ?? input.parentNode;
      const container = scope.parentElement ?? scope;
      const seen = { input, name, size };
      const evidence = () => {
        const nodes = [container, ...container.querySelectorAll('label,span,p,div,[role=progressbar],[aria-busy]')];
        return nodes.flatMap(node => {
          if (!visible(node)) return [];
          const text = node.innerText?.trim().replace(/\s+/g, ' ') || '';
          if (text.length > 260 || failed.test(text)) return [];
          if (text.toLowerCase().includes(name.toLowerCase())) return [{ kind: 'filename', text }];
          if (scope.contains(node) && (node.getAttribute('aria-busy') === 'true' ||
              node.getAttribute('role') === 'progressbar' || pendingText.test(text))) {
            return [{ kind: 'pending', text }];
          }
          return [];
        });
      };
      const before = new Set(evidence().map(row => JSON.stringify(row)));
      const exact = files => files?.length === 1 && files[0].name === name && files[0].size === size;
      const sample = () => {
        const current = readFiles(input);
        if (current.length) seen.files ??= current;
        if (!exact(seen.files)) return;
        const after = evidence().find(row => !before.has(JSON.stringify(row)));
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
      byToken.set(token, { seen, sample, observer, exact });
      return token;
    },
    async finish(token) {
      const { seen, sample, observer, exact } = byToken.get(token);
      try {
        sample();
        if (!seen.ui) await new Promise(resolve => {
          const timeout = setTimeout(resolve, 240);
          seen.done = () => { clearTimeout(timeout); resolve(); };
        });
        const verified = exact(seen.files) && Boolean(seen.ui);
        return { state: verified ? 'selected-not-sent' : 'unproven',
          expected: { name: seen.name, size: seen.size }, files: seen.files ?? [], ui: seen.ui };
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
