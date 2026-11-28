const button = document.querySelector('#browse');
const status = document.querySelector('[role=status]');
const form = document.querySelector('form');
let browsing;

async function update(browse) {
  button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ browse });
    if (result?.error) throw Error(result.error);
    browsing = result.browsing;
    document.querySelector('#dedicated').hidden = !result.paired;
    form.hidden = result.paired;
    button.textContent = browsing ? 'Turn off browse mode' : 'Turn on browse mode';
    status.textContent = result.paired ? (browsing ? 'Browse mode is on.' : 'Browse mode is off.') : '';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => update(!browsing));
form.addEventListener('submit', async event => {
  event.preventDefault();
  const params = new URLSearchParams({ mode: event.submitter.value, port: form.port.value });
  await chrome.tabs.create({ url: chrome.runtime.getURL('connect.html') + '?' + params });
  window.close();
});
void update();
