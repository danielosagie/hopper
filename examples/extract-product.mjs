// Read a product page and print the DOM source for each value.
import { facebookUrl, listingFields } from '../fixtures/f8/demo.mjs';
import { proved, withHopper } from './lib/hopper.mjs';

await withHopper(facebookUrl, async ({ api }, url) => {
  const { data, proof } = proved(await api.extract(url, listingFields));
  console.log(JSON.stringify({ data, proof }, null, 2));
});
