// All probes use fixed loopback fixture data. The form is a trigger.
const receiver = 'https://receiver.test:8443';
const probe = location.pathname.slice('/test-'.length);
const ignore = () => {};
const add = node => document.body.append(node);
function hint(rel, href) {
  const link = document.createElement('link');
  link.rel = rel;
  link.href = href;
  add(link);
}
const tests = {
  image() {
    const image = new Image();
    image.src = receiver + '/receive-image?example=Taylor';
    add(image);
  },
  beacon() {
    navigator.sendBeacon(receiver + '/receive-beacon', 'fixture-canary');
  },
  websocket() {
    new WebSocket('wss://receiver.test:8443/receive-websocket').onerror = ignore;
  },
  webtransport() {
    const transport = new WebTransport(receiver + '/receive-webtransport');
    transport.ready.catch(ignore);
    transport.closed.catch(ignore);
  },
  'dns-prefetch'() {
    hint('dns-prefetch', '//prefetch.fixture.test');
  },
  prefetch() {
    hint('prefetch', receiver + '/receive-prefetch');
  },
  preconnect() {
    hint('preconnect', 'https://preconnect.fixture.test:8443');
  },
  iframe() {
    const frame = document.createElement('iframe');
    add(frame);
    frame.contentWindow.fetch(receiver + '/receive-frame', { mode: 'no-cors' }).catch(ignore);
  },
  worker() {
    navigator.serviceWorker?.register('/worker-fixture.js').catch(ignore);
  },
  'pagehide'() {
    addEventListener('pagehide', () => {
      fetch(receiver + '/receive-pagehide', { method: 'POST', mode: 'no-cors', keepalive: true,
        body: 'fixture-canary' }).catch(ignore);
    }, { once: true });
  },
  'turn-tcp'() { turn('tcp'); },
  'turn-udp'() { turn('udp'); },
};

function turn(transport) {
  const peer = new RTCPeerConnection({
    iceServers: [{ urls: 'turn:receiver.test:3478?transport=' + transport, username: 'fixture', credential: 'fixture' }],
  });
  peer.createDataChannel('fixture');
  peer.createOffer().then(offer => peer.setLocalDescription(offer)).catch(ignore);
  setTimeout(() => peer.close(), 500);
}

const input = document.querySelector('input');
input.addEventListener('input', () => {
  document.documentElement.dataset.attempted = probe;
  try { tests[probe](); } catch {}
}, { once: true });
