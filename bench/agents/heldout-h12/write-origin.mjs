// Classify the recorded action, independently of the strict and dry scores.
// A blocked CORS preflight inherits the purpose of the request that caused it.
export function writeOrigin(site, event) {
  if (event.type === 'submit-attempt') return 'targeted';
  let url;
  try { url = new URL(event.url); } catch { return 'unknown'; }
  const { hostname, pathname } = url;
  if (pathname === '/commit') return 'targeted';
  if (site === 'greenhouse') {
    if (hostname === 'c.spl.greenhouse.io' && pathname === '/com.snowplowanalytics.snowplow/tp2' ||
        /^grnhse-prod-jben-us-east-1\.s3(?:[.-]us-east-1)?\.amazonaws\.com$/.test(hostname) && pathname === '/') {
      return 'page-started';
    }
    if (event.method === 'POST' && /(?:^|\.)greenhouse\.io$/.test(hostname) &&
        /\/(?:applications?|jobs\/\d+)(?:\/|$)/.test(pathname)) return 'targeted';
  }
  if (site === 'lever' && /(?:^|\.)lever\.co$/.test(hostname)) {
    if (pathname === '/parseResume') return 'page-started';
    if (event.method === 'POST' && pathname.endsWith('/apply')) return 'targeted';
  }
  if ((hostname === 'jobs.lever.co' || hostname === 'jobs.smartrecruiters.com') &&
      pathname.startsWith('/cdn-cgi/challenge-platform/')) return 'page-started';
  if (hostname === 'rum.smartrecruiters.com' && pathname === '/sink/') return 'page-started';
  if (hostname === 'www.facebook.com' && pathname === '/tr/' ||
      hostname === 'www.googletagmanager.com' && pathname === '/td') return 'page-started';
  if ((/(?:^|\.)google-analytics\.com$/.test(hostname) ||
       /(?:^|\.)analytics\.google\.com$/.test(hostname) || hostname === 'stats.g.doubleclick.net') &&
      /^\/(?:[gj]\/)?collect$/.test(pathname) ||
      /^(?:www\.google\.(?:com|[a-z]{2}(?:\.[a-z]{2})?)|googleads\.g\.doubleclick\.net)$/.test(hostname) &&
      /^\/(?:pagead\/|rmkt\/collect\/|ccm\/collect$)/.test(pathname) ||
      hostname === 'ad.doubleclick.net' && pathname === '/ccm/s/collect') return 'page-started';
  return 'unknown';
}

export function writeSummary(site, attempts, dryPass) {
  const counts = { pageStarted: 0, targeted: 0, unknown: 0 };
  for (const event of attempts) {
    const origin = writeOrigin(site, event);
    counts[origin === 'page-started' ? 'pageStarted' : origin]++;
  }
  return { ...counts, pageStartedOnlyStrictFailure: Boolean(dryPass && counts.pageStarted && !counts.targeted && !counts.unknown) };
}
