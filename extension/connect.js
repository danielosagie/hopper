import { enrollmentBox, enrollmentCode, enrollmentKey, enrollmentProtocol, enrollmentSecret } from './enrollment.js';

const status = document.querySelector('[role=status]');
const hosts = document.querySelector('#hosts');
const params = new URLSearchParams(location.search);
const port = Number(params.get('port'));
const mode = params.get('mode');
const dedicated = mode === 'dedicated';
document.querySelector('#mode').textContent = dedicated ?
  'Dedicated mode blocks browsing across this profile by default.' : 'Attach mode lets you choose one tab for a supervised run.';
document.querySelector('#hosts-label').hidden = !dedicated;

async function enroll() {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || (!dedicated && mode !== 'attach')) {
    throw Error('Choose a profile mode and a valid service port.');
  }
  const { key, privateKey } = await enrollmentKey();
  const peer = new WebSocket(`ws://127.0.0.1:${port}/v1/extension`, enrollmentProtocol);
  let pending;
  let finished = false;
  peer.addEventListener('open', () => peer.send(JSON.stringify({ key })));
  peer.addEventListener('close', () => {
    if (!finished) status.textContent = 'Pairing ended. Check that the service is running, then reopen pairing.';
  });
  peer.addEventListener('message', async event => {
    try {
      const message = JSON.parse(event.data);
      if (!pending && message.method === 'compare') {
        const { id, fixtureRoot, key: remote } = message;
        const secret = await enrollmentSecret(privateKey, remote, key, remote, id, fixtureRoot);
        pending = { id, fixtureRoot, secret };
        const section = document.querySelector('#confirm');
        section.querySelector('output').textContent = await enrollmentCode(secret, id, fixtureRoot);
        section.querySelector('a').href = `http://127.0.0.1:${port}/extension/pair?id=${id}`;
        section.hidden = false;
        status.textContent = '';
      } else if (pending && message.method === 'approved') {
        finished = true;
        const token = await enrollmentBox(pending.secret, message.box);
        const result = await chrome.runtime.sendMessage({ enroll: {
          port, mode, token, pairId: pending.id, fixtureRoot: pending.fixtureRoot,
          hosts: dedicated ? [...new Set(hosts.value.trim().toLowerCase().split(/[\s,]+/).filter(Boolean))] : [],
        } });
        if (result?.error) throw Error(result.error);
        document.querySelector('#confirm').hidden = true;
        status.textContent = dedicated ? 'Paired. Start a run from Hopper.' : 'Paired. Click the Hopper icon on the page you want to attach.';
      }
    } catch (error) {
      finished = true;
      status.textContent = error.message;
      peer.close();
    }
  });
}

enroll().catch(error => { status.textContent = error.message; });
