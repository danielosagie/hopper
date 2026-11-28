// Fill a listing title and print the browser read-back.
import { listingUrl } from '../fixtures/f8/demo.mjs';
import { proved, withHopper } from './lib/hopper.mjs';

await withHopper(listingUrl, async ({ api }, url) => {
  const { data } = proved(await api.see(url));
  try {
    const title = data.json.find(field => field.kind === 'text' && field.label === 'Title');
    if (!title) throw Error('Open a form with a Title field.');
    const edit = proved(await api.act(data.sessionId, [{ op: 'fill', id: title.id, value: 'Linen shirt' }]));
    console.log(JSON.stringify(edit.proof, null, 2));
  } finally {
    await api.close(data.sessionId);
  }
});
