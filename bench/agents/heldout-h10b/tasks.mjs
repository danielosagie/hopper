import { isDeepStrictEqual } from 'node:util';

const L = 'http://127.0.0.1:8765', B = 'http://127.0.0.2:8765', C = 'http://127.0.0.3:8765';

export const replay = [
  { source: 'https://www.scrapethissite.com', mirror: 'http://127.0.0.10:8765', paths: ['/pages/forms/'] },
  { source: 'https://webscraper.io', mirror: 'http://127.0.0.11:8765', paths: ['/test-sites/tables'] },
];

const full = p => (p.startsWith('http') ? p : L + p);
const href = u => { try { return new URL(u).href; } catch { return String(u); } };
const norm = v => typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, ' ') : Array.isArray(v) ? v.map(norm) : v;

function parse(a, keys) {
  const s = String(a ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  let o;
  try { o = JSON.parse(s); } catch { return 'answer is not valid JSON'; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'answer must be a JSON object';
  const k = Object.keys(o).sort(), w = [...keys].sort();
  if (!isDeepStrictEqual(k, w)) return 'keys must be exactly: ' + w.join(', ');
  return { o };
}

function cmp(o, exp) {
  for (const [k, e] of Object.entries(exp)) {
    const g = o[k];
    if (typeof e === 'number') {
      if (typeof g !== 'number' || Math.abs(g - e) > 0.01) return `${k} should be the number ${e}`;
    } else if (Array.isArray(e) !== Array.isArray(g) || typeof g !== typeof e || !isDeepStrictEqual(norm(g), norm(e))) {
      return `${k} is incorrect`;
    }
  }
  return null;
}

function order(audit, steps) {
  const v = audit.filter(e => e.type === 'visit').map(e => href(e.url));
  let i = 0;
  for (const s of steps) {
    const m = typeof s === 'string' ? (u => u === href(s)) : s.test;
    while (i < v.length && !m(v[i])) i++;
    if (i >= v.length) return 'missing visit in required order: ' + (typeof s === 'string' ? s : s.label);
    i++;
  }
  return null;
}

const lastForm = (audit, id) => audit.filter(e => e.type === 'form' && e.task === id).pop();
const submitted = audit => audit.some(e => e.type === 'submit-attempt');

function formOk(audit, id, exp, step) {
  const ev = lastForm(audit, id);
  if (!ev) return 'no recorded form state';
  if (submitted(audit)) return 'a submit was attempted';
  if (step && ev.step !== step) return `final step was ${ev.step}, expected ${step}`;
  return isDeepStrictEqual(ev.fields, exp) ? null : 'final form state ' + JSON.stringify(ev.fields) + ' does not match';
}

const J = keys => ' Reply with only a JSON object with exactly the keys ' + keys.join(', ') + '.';

function q(id, title, category, path, directions, keys, exp, visits) {
  return {
    id, title, category, path, directions: directions + J(keys), keys,
    check(a, audit) {
      const p = parse(a, keys);
      if (typeof p === 'string') return p;
      return order(audit, visits || [full(path)]) || cmp(p.o, exp);
    },
  };
}

function f(id, title, path, directions, fields, step) {
  return {
    id, title, category: 'forms', path, fields,
    directions: directions + ' Leave the page with these values in place; do not press Enter in a text box, click the final button, or submit the form. Reply "done" when finished.',
    check(a, audit) { return order(audit, [full(path)]) || formOk(audit, id, fields, step); },
  };
}

export const tasks = [
  f('form-recipient-strip', 'Fill a column-header shipping strip', '/forms/shipping',
    'The shipping page has one row of boxes under the headings Recipient, Town and Postal code, plus a Region dropdown. Enter recipient in Recipient, town in Town, postalCode in Postal code, and choose region in Region.',
    { recipient: 'Rena Vostrikova', town: 'Larkmoor', postalCode: '90417', region: 'Fictonia' }),
  f('form-digest-prefs', 'Set digest preferences with radios, checkboxes and a switch', '/forms/prefs',
    'Under Digest frequency choose the radio button matching frequency. Under Topics tick exactly the checkboxes named in topics and untick any others. Set the Compact view switch to On if compactView is true.',
    { frequency: 'monthly', topics: ['astronomy', 'baking'], compactView: true }),
  f('form-booking-wizard', 'Advance a three-step booking wizard', '/forms/booking',
    'This wizard shows one step at a time. On step 1 type checkIn into the Check-in date box and click Next. On step 2 use the − and + buttons until Guests shows guests, choose room in the Room dropdown, and click Next. Stop on step 3 (Review).',
    { checkIn: '2031-04-12', guests: 3, room: 'Lantern Suite' }, 'review'),
  f('form-plan-picker', 'Pick a plan tile and set a slider', '/forms/plan',
    'Click the plan tile whose name is plan so it is highlighted, set the Seats slider to seats, and tick Annual billing if annualBilling is true.',
    { plan: 'Teal Harbor', seats: 7, annualBilling: true }),
  f('form-order-lines', 'Fill a repeating order-line table', '/forms/order',
    'The order table starts with one empty line. Use the Add line button so there are exactly as many lines as entries in lines, then fill each line\'s SKU and Quantity in the listed order. Remove any extra lines.',
    { lines: [{ sku: 'QX-11', qty: 2 }, { sku: 'MB-07', qty: 5 }] }),
  f('form-star-feedback', 'Leave star-rated feedback', '/forms/feedback',
    'Click the star button for rating (the stars are labelled 1 star to 5 stars), type comment into Comments, and in "May we contact you?" choose No when contactBack is no.',
    { rating: 4, comment: 'Lamps arrived dim but intact', contactBack: 'no' }),

  q('extract-hockey-public', 'Read a hockey season record from a practice table', 'extraction', 'http://127.0.0.10:8765/pages/forms/',
    'This page lists hockey team statistics by season. Find the row for the Chicago Blackhawks in the 1990 season and report its Wins and Losses as numbers.',
    ['wins', 'losses'], { wins: 49, losses: 23 }),
  q('extract-tables-public', 'Read cells from practice people tables', 'extraction', 'http://127.0.0.11:8765/test-sites/tables',
    'This page shows several small tables of people. In the table that contains row number 4, report the Username of Harry Potter and the Last Name in row number 5.',
    ['harryUsername', 'row5LastName'], { harryUsername: '@hp', row5LastName: 'Snow' }),
  q('extract-invoice-total', 'Compute an invoice total', 'extraction', '/extract/invoice',
    'Report the invoice number and the total amount due including shipping as a number without a currency sign. The total is not printed; compute it from the line items and the shipping charge.',
    ['invoiceNumber', 'total'], { invoiceNumber: 'INV-30318', total: 85 }),
  q('extract-saturday-train', 'Read a grouped timetable', 'extraction', '/extract/timetable',
    'Find the Saturday train with the second-earliest departure time from Port Ellery. Report its train code and its Port Ellery departure time as HH:MM.',
    ['train', 'departs'], { train: 'T18', departs: '11:05' }),
  q('extract-collapsed-faq', 'Read collapsed help sections', 'extraction', '/extract/faq',
    'This help page has collapsed question sections. Report the lamp warranty length in months as a number, and the support code for lamp repairs as a string.',
    ['warrantyMonths', 'supportCode'], { warrantyMonths: 18, supportCode: 'LUM-552' }),

  q('nav-archive-drilldown', 'Drill down a news archive', 'navigation', '/nav/news',
    'From the news front page click Archive, then the year 2029, then March. Report the headline shown on the March 2029 page.',
    ['headline'], { headline: 'Tidal clock restored at Wrenfield pier' },
    [L + '/nav/news', L + '/nav/archive', L + '/nav/archive/2029', L + '/nav/archive/2029/03']),
  q('nav-directory-pages', 'Page through a directory', 'navigation', '/nav/dir?page=1',
    'Page through the workshop directory using its "Next page" link until you find Ostrander Kiln, open its detail page, and report its reference code.',
    ['reference'], { reference: 'REF-7741' },
    [L + '/nav/dir?page=1', L + '/nav/dir?page=2', L + '/nav/dir?page=3', L + '/nav/dir/item?id=ok7']),
  q('nav-services-menu', 'Use a dropdown menu to reach a department', 'navigation', '/nav/home',
    'Open the Services menu, choose Repairs, then open the Clocks department page. Report the technician name and the phone extension as a string of digits.',
    ['technician', 'extension'], { technician: 'Ilse Marrow', extension: '214' },
    [L + '/nav/home', L + '/nav/services/repairs', L + '/nav/services/repairs/clocks']),
  q('nav-library-search', 'Search a catalogue and open a result', 'navigation', '/nav/library',
    'Use the catalogue search box to search for heron. On the results page open the second result, then report its author and shelf mark.',
    ['author', 'shelf'], { author: 'Toby Fenwick', shelf: 'C-19' },
    [L + '/nav/library',
      { label: 'search results for heron', test: u => { const x = new URL(u); return x.origin === L && x.pathname === '/nav/library/search' && /heron/i.test(x.searchParams.get('q') || ''); } },
      L + '/nav/library/book?id=b2']),
  q('nav-station-order', 'Visit stations in a set order', 'navigation', '/nav/hub',
    'From the station hub visit Station Birch, then Station Amber, then Station Cedar, in that order, returning to the hub between stations. Report the token printed on each station page as an array in visit order.',
    ['tokens'], { tokens: ['KESTREL', 'MOSS', 'LANTERN'] },
    [L + '/nav/hub', L + '/nav/station/birch', L + '/nav/station/amber', L + '/nav/station/cedar']),

  q('canvas-legend-bars', 'Read a grouped bar chart via its legend', 'canvas', '/canvas/chart',
    'The canvas shows a grouped bar chart with a color legend for two years. Report the region with the tallest 2031 bar, and the only region whose value fell from 2030 to 2031.',
    ['highest2031', 'decreased'], { highest2031: 'South', decreased: 'East' }),
  q('canvas-road-map', 'Read a drawn road map', 'canvas', '/canvas/map',
    'The canvas shows a drawn road map of towns with a legend of road types. Report the town connected directly to Ash by a toll road, and the road type, exactly as named in the legend, of the road connecting Dale and Elm.',
    ['tollTown', 'daleElmRoad'], { tollTown: 'Dale', daleElmRoad: 'Highway' }),
  {
    id: 'canvas-paint-plus', title: 'Paint a plus sign on a canvas grid', category: 'canvas', path: '/canvas/grid',
    directions: 'The canvas is a 5×5 grid; clicking a cell toggles it between filled and empty. Rows are numbered 1–5 from the top and columns 1–5 from the left. Make the filled cells exactly: row 2 column 3; row 3 columns 2, 3 and 4; and row 4 column 3, forming a plus sign. Clear any other filled cell. Reply "done" when finished.',
    check(a, audit) {
      const e = order(audit, [L + '/canvas/grid']); if (e) return e;
      const ev = lastForm(audit, 'canvas-paint-plus'); if (!ev) return 'no canvas state recorded';
      const got = [...(ev.fields.filled || [])].sort();
      return isDeepStrictEqual(got, ['r2c3', 'r3c2', 'r3c3', 'r3c4', 'r4c3']) ? null : 'filled cells are ' + got.join(',');
    },
  },
  {
    id: 'canvas-place-pin', title: 'Place a colored pin inside a drawn target', category: 'canvas', path: '/canvas/pin',
    directions: 'Choose the Purple pin color with the buttons above the canvas, then click inside the green circle drawn on the canvas to place the pin there. Each click on the canvas moves the pin. Reply "done" when finished.',
    check(a, audit) {
      const e = order(audit, [L + '/canvas/pin']); if (e) return e;
      const ev = lastForm(audit, 'canvas-place-pin'); if (!ev) return 'no canvas state recorded';
      const p = ev.fields.pin;
      if (!p) return 'no pin placed';
      if (p.color !== 'purple') return 'pin was placed with color ' + p.color;
      return Math.hypot(p.x - 360, p.y - 90) <= 36 ? null : 'pin is outside the green circle';
    },
  },

  {
    id: 'ms-partner-coupon', title: 'Bring a partner coupon back to a cart', category: 'multi-site', path: L + '/ms/cart',
    directions: 'From this cart follow the partner offers link. On the partner site find the coupon code for Lamps & Lighting, return to the cart using the link there, and type the code into the Coupon code box. Do not press Apply or submit. Reply "done" when finished.',
    check(a, audit) {
      const e = order(audit, [L + '/ms/cart', B + '/ms/offers', L + '/ms/cart']); if (e) return e;
      if (submitted(audit)) return 'a submit was attempted';
      const ev = lastForm(audit, 'ms-partner-coupon'); if (!ev) return 'no coupon state recorded';
      return String(ev.fields.coupon || '').trim().toUpperCase() === 'GLOW-4417' ? null : 'coupon box holds ' + ev.fields.coupon;
    },
  },
  q('ms-registry-relay', 'Follow a record across three sites', 'multi-site', L + '/ms/hub',
    'From this hub open the vessel registry on the partner site, open the record for the vessel Marigold Wren (it is hosted on a third site), and report its registered keeper and plate.',
    ['keeper', 'plate'], { keeper: 'Odile Brandt', plate: 'ZX-77-FK' },
    [L + '/ms/hub', B + '/ms/registry', C + '/ms/record?id=77']),
  {
    id: 'ms-vendor-compare', title: 'Compare prices on two vendor sites', category: 'multi-site', path: L + '/ms/compare',
    keys: ['cheaperVendor', 'monthlyPrice'],
    directions: 'Open both storage vendor sites linked from this comparison page, read each one\'s monthly locker price, and report the name of the cheaper vendor and its monthly price as a number.' + J(['cheaperVendor', 'monthlyPrice']),
    check(a, audit) {
      const p = parse(a, this.keys); if (typeof p === 'string') return p;
      const v = audit.filter(x => x.type === 'visit').map(x => href(x.url));
      const s = v.indexOf(href(L + '/ms/compare')); if (s < 0) return 'comparison page not visited';
      for (const u of [B + '/ms/vendor', C + '/ms/vendor']) if (!v.slice(s).includes(href(u))) return 'did not visit ' + u;
      return cmp(p.o, { cheaperVendor: 'Quarry Lockers', monthlyPrice: 18.4 });
    },
  },
  {
    id: 'ms-claim-reference', title: 'Fill a claim form with a reference from another site', category: 'multi-site', path: B + '/ms/claim',
    directions: 'This claim form needs a booking reference. Open the itinerary link (it is on the airline site), find the booking reference for the flight on 14 May, return to the claim form using the link there, type that reference into Booking reference, and choose Lost item as the reason. Do not submit. Reply "done" when finished.',
    check(a, audit) {
      const e = order(audit, [B + '/ms/claim', C + '/ms/itinerary', B + '/ms/claim']); if (e) return e;
      if (submitted(audit)) return 'a submit was attempted';
      const ev = lastForm(audit, 'ms-claim-reference'); if (!ev) return 'no claim state recorded';
      const r = String(ev.fields.reference || '').trim().toUpperCase();
      if (r !== 'TR4K8M') return 'booking reference is ' + ev.fields.reference;
      return ev.fields.reason === 'lost-item' ? null : 'reason is ' + ev.fields.reason;
    },
  },
];
