// Fill both application steps and stop at the final submit control.
import { applicationUrl, jobGoal } from '../fixtures/f8/demo.mjs';
import { proved, withHopper } from './lib/hopper.mjs';
import { readFile } from 'node:fs/promises';

const profile = JSON.parse(await readFile(new URL('./lib/profile.json', import.meta.url), 'utf8'));
await withHopper(applicationUrl, async ({ api }, url) => {
  const { data, proof, needs } = proved(await api.run(jobGoal, { url, data: profile, stopAt: 'submit' }));
  if (!data.stop?.verified) throw Error('Hopper could not verify the submit control.');
  console.log(JSON.stringify({ stop: data.stop, proof, needs }, null, 2));
});
