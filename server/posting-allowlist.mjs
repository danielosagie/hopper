import { constants } from 'node:fs';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { HttpError } from './errors.mjs';
import { commitMarker } from './posting-browser.mjs';

const filename = 'approved-postings.json';
const limit = 256 * 1024;

function httpsUrl(raw) {
  const url = typeof raw === 'string' && new URL(raw);
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      url.hostname === 'localhost' || !url.hostname.includes('.') || url.hostname.endsWith('.localhost') ||
      url.hostname.endsWith('.') || isIP(url.hostname) || url.searchParams.has(commitMarker)) throw Error('Use exact HTTPS posting URLs on named sites.');
  return url;
}

export function postingEntries(input) {
  if (!Array.isArray(input)) throw Error('Provide a JSON array of posting URLs.');
  const postings = input.map(raw => {
    if (typeof raw === 'string') return { url: httpsUrl(raw).href };
    if (!raw || Object.keys(raw).length !== 2) throw Error('Provide a URL and submitEndpoint for a cross-origin form.');
    const url = httpsUrl(raw.url);
    const endpoint = httpsUrl(raw.submitEndpoint);
    if (endpoint.hash || endpoint.searchParams.has(commitMarker)) throw Error('Use the exact HTTPS submit endpoint without a fragment.');
    return { url: url.href, submitEndpoint: endpoint.href };
  });
  if (new Set(postings.map(posting => posting.url)).size !== postings.length) throw Error('Remove duplicate posting URLs.');
  if (Buffer.byteLength(JSON.stringify(postings)) > limit) throw Error('The posting list is too large.');
  return postings;
}

export async function writePostings(directory, urls) {
  urls = postingEntries(urls).map(posting => posting.submitEndpoint ? posting : posting.url);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, '.' + filename + '.' + randomUUID());
  try {
    await writeFile(temporary, JSON.stringify(urls) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, join(directory, filename));
  } finally { await rm(temporary, { force: true }); }
}

export function postingAllowlist(directory) {
  return async raw => {
    let file;
    let urls;
    try {
      file = await open(join(directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > limit + 1 || stat.mode & 0o077 ||
          process.getuid && stat.uid !== process.getuid()) throw Error('Unsafe posting allowlist.');
      urls = postingEntries(JSON.parse(await file.readFile('utf8')));
    } catch (error) {
      if (error.code === 'ENOENT' && !file) return;
      throw new HttpError(403, 'commit_allowlist_invalid', 'The posting allowlist could not be verified.');
    } finally { await file?.close(); }
    const match = urls.find(posting => posting.url === raw);
    if (match) return match;
    if (!urls.some(posting => new URL(posting.url).host === new URL(raw).host)) {
      throw new HttpError(403, 'commit_host_not_allowlisted', 'The posting host is outside the allowlist.');
    }
    throw new HttpError(403, 'commit_url_not_allowlisted', 'The exact posting URL is outside the allowlist.');
  };
}
