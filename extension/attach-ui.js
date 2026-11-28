const icon = { off: '#63717a', on: '#087b46' };

export async function tabIcon(tabId, attached = false, title) {
  const imageData = {};
  for (const size of [16, 32]) {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.scale(size / 16, size / 16);
    ctx.fillStyle = attached ? icon.on : icon.off;
    ctx.beginPath();
    ctx.roundRect(0, 0, 16, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(4, 4, 2, 8);
    ctx.fillRect(10, 4, 2, 8);
    ctx.fillRect(6, 7, 4, 2);
    imageData[size] = ctx.getImageData(0, 0, size, size);
  }
  const tab = tabId === undefined ? {} : { tabId };
  await Promise.all([
    chrome.action.setIcon({ ...tab, imageData }),
    chrome.action.setTitle({ ...tab, title: title ?? (attached ? 'Hopper attached. Click to detach.' : 'Hopper') }),
  ]);
}

export async function updateBanner(tabId, state) {
  await chrome.scripting.executeScript({ target: { tabId }, func: render, args: [state] });
}

function render(state) {
  const id = 'hopper-attachment-banner';
  document.getElementById(id)?.remove();
  if (!state) return;

  const host = document.createElement('div');
  host.id = id;
  host.dataset.hopperState = state;
  host.style.cssText = 'all:initial!important;position:fixed!important;bottom:16px!important;right:16px!important;z-index:2147483647!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;align-items:center;gap:14px;max-width:calc(100vw - 48px);padding:9px 12px;border-radius:8px;background:#103c2e;color:white;font:14px/1.4 system-ui;box-shadow:0 2px 12px #0017';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.textContent = state === 'attached' ? 'Hopper agent attached' :
    state === 'paused' ? 'Hopper disconnected. Detach, then reload to browse.' : 'Hopper detached. Reload to resume browsing.';
  bar.append(message);
  if (state !== 'detached') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Detach';
    button.style.cssText = 'cursor:pointer;padding:5px 10px;border:0;border-radius:4px;background:#eef8f1;color:#103c2e;font:inherit';
    button.addEventListener('click', async event => {
      if (!event.isTrusted) return;
      button.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ detach: true });
        if (result?.error) throw Error(result.error);
      } catch {
        message.textContent = 'Click the Hopper toolbar icon to detach.';
        button.disabled = false;
      }
    });
    bar.append(button);
  }
  shadow.append(bar);
  document.documentElement.append(host);
}
