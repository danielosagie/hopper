import { badRequest, issue } from './errors.mjs';

const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const documentUrl = (url, base) => {
  const parsed = new URL(url, base);
  parsed.hash = '';
  return parsed.href;
};

export function requiredVisits(goal, supplied, startUrl) {
  if (supplied !== undefined && (!Array.isArray(supplied) || supplied.length > 24 ||
      supplied.some(value => typeof value !== 'string' || !value.trim() || value.length > 3000))) {
    throw badRequest('Provide up to 24 required visit URLs, paths or page titles in order.');
  }
  const explicit = (supplied ?? []).map(value => {
    value = value.trim();
    if (!/^(?:https?:\/\/|\/)/i.test(value)) return { name: value, exact: true };
    try { return { name: value, url: documentUrl(value, startUrl) }; }
    catch { throw badRequest('Use absolute URLs or paths relative to the starting origin.'); }
  });
  const phrase = /\b(?:follow\s+(?:its|their|the)\s+(website)(?:\s+link)?|follow\s+(?:the\s+)?["“]?([\p{L}\p{N} -]{1,50}?)["”]?\s+link|(?:open|visit|read|go to|navigate to)\s+(?:the\s+)?(?:["“]([^"”\n]{1,120})["”]|(contact)\b|([\p{L}\p{N} -]{0,50}?(?:\bguide|\bhome\s*page))\b))/giu;
  const implied = [...String(goal ?? '').matchAll(phrase)].map(([, website, link, title, contact, page]) =>
    ({ name: website ?? link ?? title ?? contact ?? page, exact: Boolean(title) }));
  return { explicit, implied };
}

export function checkVisits(required, visits) {
  function matches({ name, url, exact }, visit) {
    if (url) return visit.url === url;
    const wanted = normalize(name);
    const title = normalize(visit.title ?? '');
    const label = normalize(visit.label ?? '');
    if (title === wanted) return true;
    if (exact) return label === wanted;
    if (wanted === 'website') return label === wanted || /\b(?:official|business) website\b/.test(label);
    const path = new URL(visit.url).pathname;
    const slug = normalize(path.split('/').filter(Boolean).at(-1) ?? '');
    if (/\bhome\s?page$/.test(wanted)) {
      const subject = wanted.replace(/\s*\bhome\s?page$/, '').replace(/^business$/, '');
      return (label === 'website' || label === 'home' || slug === 'home' || /\bhome\b/.test(title) || subject && !slug) &&
        (!subject || title.includes(subject) || slug === subject);
    }
    return label === wanted || slug === wanted || title.startsWith(wanted + ' ') || title.endsWith(' ' + wanted);
  }
  for (const sequence of [required.explicit, required.implied]) {
    let after = 0;
    for (const destination of sequence) {
      const index = visits.findIndex((visit, index) => index >= after && matches(destination, visit));
      if (index < 0) return issue('required_page_unvisited', 'Visit ' + destination.name + ' before completing the goal.',
        'Open the required document and verify its URL in visited.');
      after = index + 1;
    }
  }
}
