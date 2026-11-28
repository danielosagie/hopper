import { clean } from '../src/observe.mjs';
import { robotsUserAgent } from '../src/robots.mjs';
import { documentKey } from './task-boards.mjs';

function feedFor(source) {
  const board = new URL(source);
  const slug = /^\/([\w-]+)\/?$/.exec(board.pathname)?.[1];
  if (!slug || board.protocol !== 'https:' || board.port) return;
  if (/^(?:job-)?boards\.greenhouse\.io$/.test(board.hostname)) {
    return { family: 'greenhouse', url: 'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs?content=true', board, slug };
  }
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(board.hostname)) {
    const origin = board.hostname === 'jobs.eu.lever.co' ? 'https://api.eu.lever.co' : 'https://api.lever.co';
    return { family: 'lever', url: origin + '/v0/postings/' + slug + '?mode=json', board, slug };
  }
}

function htmlText(html) {
  return String(html ?? '').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|quot|apos|#[0-9]+|#x[\da-f]+);/gi, ' ');
}
function requirements(text) {
  const content = clean(text);
  const start = /(?:qualifications|requirements|what (?:you(?:'|’)ll bring|we(?:'|’)re looking for))\s*:?\s/i.exec(content);
  return content.slice(start?.index ?? 0, (start?.index ?? 0) + 3000);
}

function greenhouseApplication(feed, row, id) {
  if (!URL.canParse(row.absolute_url)) return;
  const advertised = new URL(row.absolute_url);
  if (advertised.protocol !== 'https:' || advertised.username || advertised.password ||
      /\bgreenhouse\.io$/i.test(advertised.hostname) || advertised.searchParams.get('gh_jid') !== id ||
      !advertised.searchParams.getAll('gh_jid').every(token => token === id)) return;
  const url = new URL('/embed/job_app', feed.board.origin);
  url.search = new URLSearchParams({ for: feed.slug, token: id });
  return url.href;
}

export function postingDetails(source, payload) {
  const feed = feedFor(source);
  if (!feed) return [];
  const greenhouse = feed.family === 'greenhouse';
  const rows = greenhouse ? payload?.jobs : payload;
  if (!Array.isArray(rows)) throw Error('The public posting feed did not return a jobs array');
  return rows.flatMap(row => {
    const id = String(row?.id ?? '');
    const title = clean(greenhouse ? row?.title : row?.text).slice(0, 300);
    if (!title || !(greenhouse ? /^\d+$/.test(id) : /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))) return [];
    const url = greenhouse ? 'https://job-boards.greenhouse.io/' + feed.slug + '/jobs/' + id + '#app' :
      feed.board.origin + '/' + feed.slug + '/' + id + '/apply';
    const lists = Array.isArray(row.lists) ? row.lists : [];
    const relevant = lists.filter(list => /qualifications|requirements|what (?:you|we)|experience|skills/i.test(list?.text ?? ''));
    const locations = greenhouse ? row.location?.name :
      [...new Set([row.categories?.location, ...(Array.isArray(row.categories?.allLocations) ? row.categories.allLocations : [])])]
        .filter(value => typeof value === 'string' && value).join(' / ');
    const details = greenhouse ? htmlText(row.content) :
      relevant.length ? relevant.map(list => htmlText(list.content)).join(' ') : row.descriptionPlain;
    return [{ id: documentKey(url), url, title, location: clean(locations).slice(0, 250),
      applicationUrl: greenhouse ? greenhouseApplication(feed, row, id) : undefined,
      country: !greenhouse && /^[A-Z]{2}$/.test(row.country ?? '') ? row.country : undefined,
      requirements: requirements(details), source, evidence: { url: feed.url, link: url, text: title } }];
  });
}

async function readFeed(feed, { signal, admit, archive }) {
  const previous = await archive.read('GET', feed);
  if (previous) return previous.body;
  await admit(feed);
  const response = await fetch(feed, { method: 'GET', redirect: 'error', credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: { Accept: 'application/json', 'User-Agent': robotsUserAgent } });
  if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw Error('Public posting feed returned HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 10 * 1024 * 1024) throw Error('Public posting feed exceeds 10 MiB');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const body = Buffer.concat(chunks, bytes);
  await archive.write('GET', feed, { status: response.status, headers: {}, body });
  return body;
}

export async function enrichPostings(source, roles, page) {
  const feed = feedFor(source);
  if (!feed) return { roles };
  try {
    const rows = postingDetails(source, JSON.parse(await readFeed(feed.url, page)));
    const combined = new Map(roles.map(role => [role.id, role]));
    const company = roles[0]?.company ?? feed.slug;
    for (const row of rows) {
      const old = combined.get(row.id);
      combined.set(row.id, old ? { ...old, title: row.title, location: row.location || old.location, applicationUrl: row.applicationUrl,
        requirements: row.requirements, country: row.country, postingDetailsUrl: feed.url } : { ...row, company, postingDetailsUrl: feed.url });
    }
    return { roles: [...combined.values()], postingFeed: { url: feed.url, roles: rows.length } };
  } catch (error) {
    page.signal.throwIfAborted();
    return { roles, postingFeed: { url: feed.url, error: error.message } };
  }
}
