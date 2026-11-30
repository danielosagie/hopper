// Greenhouse hides its native input and renders a filename only after S3 succeeds.
// Display the browser's local selection in the replay without simulating an upload.
export function showLocalResume() {
  const watchers = new WeakMap();
  window.addEventListener('change', event => {
    const input = event.target;
    if (!event.isTrusted || !input.matches?.('input#resume[type=file]')) return;
    const group = input.closest('.file-upload[role=group]');
    if (!group || !input.form) return;
    watchers.get(group)?.disconnect();
    let output = group.querySelector('output[data-replay-resume]');
    if (!output) {
      output = document.createElement('output');
      output.setAttribute('data-replay-resume', '');
      group.append(output);
    }
    const files = input.files;
    output.textContent = files.length === 1 ? 'Selected locally: ' + files[0].name : '';
    if (files.length !== 1) return;
    // The blocked upload leaves the progress indicator pending. Keep the
    // detached native input in its original form group, with its FileList.
    const observer = new MutationObserver(() => {
      if (!input.isConnected && group.isConnected) {
        const replacement = group.querySelector('input#resume[type=file]');
        if (replacement) {
          if (!replacement.files.length) replacement.files = files;
        } else {
          group.append(input);
        }
        observer.disconnect();
      }
    });
    watchers.set(group, observer);
    observer.observe(group, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 4000);
  }, true);
}

export async function observeLocalResume() {
  const selector = 'input#resume[type=file]';
  const group = document.getElementById('upload-label-resume')?.closest('.file-upload[role=group]');
  const display = group?.querySelector('output[data-replay-resume]');
  if (display && !group.querySelector(selector)) {
    await new Promise(resolve => {
      const observer = new MutationObserver(() => { if (group.querySelector(selector)) finish(); });
      const timer = setTimeout(finish, 4000);
      function finish() {
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      }
      observer.observe(group, { childList: true, subtree: true });
    });
  }
  const files = group?.querySelector(selector)?.files ?? [];
  return { files: [...files].map(({ name, size }) => ({ name, size })),
    localDisplay: display?.checkVisibility() ? display.innerText : null,
    siteDisplay: group?.querySelector('.file-upload__filename')?.innerText ?? null };
}

export async function waitForResumeSetup(page, archive) {
  const response = await page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && response.request().frame() === page.mainFrame() &&
      url.origin === 'https://boards.greenhouse.io' &&
      url.pathname === '/uncacheable_attributes/presigned_fields' &&
      response.ok() && archive.has('GET', url.href);
  }, { timeout: 12000 });
  const error = await response.finished();
  if (error) throw error;
}
