import { sign, validNonce } from './pairing.js';

export const enrollmentProtocol = 'hopper-enrollment-v1';
const encoder = new TextEncoder();
const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');

export async function enrollmentKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const key = [...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))];
  return { key, privateKey: pair.privateKey };
}

export async function enrollmentSecret(privateKey, remote, client, service, id, fixtureRoot) {
  if (!Array.isArray(remote) || remote.length !== 65 ||
      !remote.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255) || !validNonce(id)) {
    throw Error('Invalid pairing key.');
  }
  const publicKey = await crypto.subtle.importKey('raw', Uint8Array.from(remote),
    { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits']);
  const info = encoder.encode(JSON.stringify([enrollmentProtocol, client, service, id, fixtureRoot]));
  return hex(new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: Uint8Array.from(id.match(/../g), byte => parseInt(byte, 16)), info,
  }, material, 256)));
}

export async function enrollmentCode(secret, id, fixtureRoot) {
  const proof = await sign(secret, 'pairing-code', id, enrollmentProtocol, fixtureRoot);
  return String(parseInt(proof.slice(0, 12), 16) % 100000000).padStart(8, '0');
}

export async function enrollmentBox(secret, values) {
  const encoded = Uint8Array.from(secret.match(/../g), byte => parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', encoded, 'AES-GCM', false, ['encrypt', 'decrypt']);
  if (typeof values === 'string') {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(values));
    return { iv: [...iv], body: [...new Uint8Array(body)] };
  }
  const body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Uint8Array.from(values.iv) }, key, Uint8Array.from(values.body));
  return new TextDecoder().decode(body);
}
