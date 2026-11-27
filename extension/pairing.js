const encoder = new TextEncoder();
export const protocol = 'fc-cdp-v2';
const delays = [1000, 2000, 4000, 8000, 16000, 30000];
export const reconnectDelay = attempt => delays[attempt];
export const nonce = () => [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
export const validNonce = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

const payload = (role, client, service, fixtureRoot) => encoder.encode(JSON.stringify([protocol, role, client, service, fixtureRoot]));
const keyFor = (secret, use) => crypto.subtle.importKey('raw', Uint8Array.from(secret.match(/../g), byte => parseInt(byte, 16)),
  { name: 'HMAC', hash: 'SHA-256' }, false, [use]);

export async function sign(secret, role, client, service, fixtureRoot) {
  const signature = await crypto.subtle.sign('HMAC', await keyFor(secret, 'sign'), payload(role, client, service, fixtureRoot));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function verify(secret, proof, role, client, service, fixtureRoot) {
  if (!validNonce(proof)) return false;
  return crypto.subtle.verify('HMAC', await keyFor(secret, 'verify'),
    Uint8Array.from(proof.match(/../g), byte => parseInt(byte, 16)), payload(role, client, service, fixtureRoot));
}

// Bind every subsequent frame to this handshake, its direction and its sequence.
export function frameCodec(secret, client, service, fixtureRoot, role) {
  const key = sign(secret, 'frames', client, service, fixtureRoot);
  const outgoing = key.then(value => keyFor(value, 'sign'));
  const incoming = key.then(value => keyFor(value, 'verify'));
  const remote = role === 'service' ? 'extension' : 'service';
  let sent = 0;
  let received = 0;
  let sending = Promise.resolve();
  let receiving = Promise.resolve();
  return {
    send(message, write, failed) {
      const sequence = ++sent;
      const body = JSON.stringify(message);
      sending = sending.then(async () => {
        const data = encoder.encode(JSON.stringify([role, sequence, body]));
        const mac = await crypto.subtle.sign('HMAC', await outgoing, data);
        write(JSON.stringify({ sequence, body, mac: Array.from(new Uint8Array(mac)) }));
      }).catch(failed);
    },
    receive(frame, handle, failed) {
      receiving = receiving.then(async () => {
        const { sequence, body, mac } = JSON.parse(frame);
        if (sequence !== ++received || typeof body !== 'string' || !Array.isArray(mac) || mac.length !== 32 ||
            !await crypto.subtle.verify('HMAC', await incoming, Uint8Array.from(mac),
              encoder.encode(JSON.stringify([remote, sequence, body])))) throw Error('Invalid paired frame.');
        handle(JSON.parse(body));
      }).catch(failed);
    },
  };
}
