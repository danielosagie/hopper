import { readFile } from 'node:fs/promises';

const fixture = name => readFile(new URL('./' + name + '.html', import.meta.url), 'utf8');
export const listingUrl = 'https://fixture.invalid/wizard';
export const applicationUrl = 'https://jobs.lever.co/f8-fixture';
const job = '/f8-fixture/aabbccdd-abcd-abcd-abcd-000000000001';
export const facebookUrl = 'https://fixture.invalid/item/100';
export const poshmarkUrl = 'https://fixture.invalid/item/101';
export const bikeZapUrl = 'https://fixture.invalid/replay-bikezap';
const pages = new Map([
  ['https://fixture.invalid/dispatch', await fixture('../dispatch')],
  [listingUrl, await fixture('listing-wizard')],
  [applicationUrl, `<h1>Open jobs</h1><main><a href="${job}">Product Engineer</a></main>`],
  [new URL(job, applicationUrl).href, `<h1>Product Engineer</h1><a href="${job}/apply">Apply for this job</a>`],
  [new URL(job + '/apply', applicationUrl).href, await fixture('application-wizard')],
  [facebookUrl, await fixture('facebook-listing')],
  [poshmarkUrl, await fixture('poshmark-listing')],
  [bikeZapUrl, '<h1>Bike marketplace</h1><form action="/search/"><input type="search" name="q" placeholder="Search bikes"></form>'],
  ['https://fixture.invalid/search/?q=bike', '<h1>Search the marketplace</h1><p>Browse categories</p>' +
    '<a href="/search/">Search</a><a href="/tips/">Tips &amp; guides</a><a href="/electronics/">Electronics</a>'],
]);

export function resolveF8(url) {
  if (pages.has(url)) return { html: pages.get(url) };
}

export const listing = { title: 'Linen button-down shirt', description: 'Synthetic test item', price: 45, condition: 'Used - Good' };
export const profile = { first: 'Taylor', last: 'Fixture', email: 'test@example.com', website: 'https://example.com', country: 'United States', sponsor: 'No' };
export const listingGoal = 'Fill this listing with this item, through every step, stop before the publish button.';
export const jobGoal = 'Open the first Engineer job at this company, fill the application with this profile, stop before submit.';
export const listingFields = { type: 'object', properties: { title: { type: 'string' }, price: { type: 'number' }, condition: { type: 'string' } },
  required: ['title', 'price', 'condition'], additionalProperties: false };
