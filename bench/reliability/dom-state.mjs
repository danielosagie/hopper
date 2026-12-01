// Run in the independent browser worker. Read rendered controls and text.
export function visibleState(options) {
  const root = options?.root ? document.querySelector(options.root) : document.body;
  const visible = element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible';
  const fields = Object.create(null);
  const ambiguous = new Set();
  const requiredBlanks = [];
  const controls = root?.querySelectorAll('input, textarea, select, [contenteditable=true], [aria-checked], [aria-pressed], [aria-selected]') ?? [];
  for (const control of controls) {
    if (!visible(control) || ['password', 'hidden', 'file', 'submit', 'button'].includes(control.type)) continue;
    const label = control.getAttribute('aria-label') || [...(control.labels ?? [])]
      .map(element => element.textContent.trim()).filter(Boolean).join(' ') || control.placeholder || control.name || control.id || control.textContent.trim();
    if (!label) continue;
    if (control.validity?.valueMissing) requiredBlanks.push({ label, name: control.name });
    const aria = control.getAttribute('aria-checked') ?? control.getAttribute('aria-pressed') ?? control.getAttribute('aria-selected');
    const value = aria != null ? aria === 'true' : ['checkbox', 'radio'].includes(control.type) ? control.checked :
      control.value ?? control.innerText;
    if (Object.hasOwn(fields, label)) ambiguous.add(label);
    else fields[label] = value;
  }
  for (const label of ambiguous) delete fields[label];
  return { fields, requiredBlanks, view: (root?.innerText ?? '').slice(0, 24000), visits: [location.href] };
}
