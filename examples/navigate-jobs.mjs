// Find the first Engineer application from a job board.
import { applicationUrl, jobGoal } from '../fixtures/f8/demo.mjs';
import { withHopper } from './lib/hopper.mjs';

await withHopper(applicationUrl, async ({ advanced }, url) => {
  const result = await advanced.navigate(url, jobGoal);
  if (!result.reached) throw Error(result.error ?? 'Hopper could not find an application.');
  console.log(JSON.stringify(result.path, null, 2));
});
