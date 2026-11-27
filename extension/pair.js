const form = document.querySelector('form');
const status = document.querySelector('[role=status]');
chrome.storage.local.get('pairing').then(({ pairing }) => {
  if (!pairing) return;
  form.port.value = pairing.port;
  form.hosts.value = pairing.hosts?.join(', ') ?? '';
  form.fixtureRoot.value = pairing.fixtureRoot ?? '';
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const pairing = { port: Number(form.port.value), token: form.token.value, fixtureRoot: form.fixtureRoot.value.trim(),
      hosts: [...new Set(form.hosts.value.trim().toLowerCase().split(/[\s,]+/).filter(Boolean))] };
    const result = await chrome.runtime.sendMessage({ pairing });
    if (result?.error) throw Error(result.error);
    form.token.value = '';
    status.textContent = 'Paired.';
  } catch (error) {
    status.textContent = error.message;
  }
});
