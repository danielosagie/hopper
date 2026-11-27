const button = document.querySelector('button');
const status = document.querySelector('[role=status]');
let browsing;

async function update(browse) {
  button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ browse });
    if (result?.error) throw Error(result.error);
    browsing = result.browsing;
    button.textContent = browsing ? 'Turn off browse mode' : 'Turn on browse mode';
    status.textContent = browsing ? 'Browse mode is on.' : 'Browse mode is off.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => update(!browsing));
void update();
