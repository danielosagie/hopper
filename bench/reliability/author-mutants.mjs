import { writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { fromCheckout } from './bench-input.mjs';
import { lastJsonObject } from './answer.mjs';
import { checkedMutation, replayOracle, sites } from './mutate-fixture.mjs';

const [l4, output] = process.argv.slice(2);
if (!l4 || !output) throw Error('Pass the L4 checkout and author receipt path.');
const { remoteClient, sol } = await fromCheckout(l4, 'bench/remote/models.mjs');
const client = await remoteClient(sol, false);
const instructions = 'You author offline browser regression fixtures. Return one JSON object. You have no tools.';
const kinds = ['rename', 'move', 'required', 'option', 'delay'];
const assignments = kinds.flatMap(kind => {
  const eligible = Object.keys(sites).filter(task => kind === 'delay' || Object.hasOwn(sites[task], kind));
  return Array.from({ length: 10 }, (_, index) => ({ kind, task: eligible[index % eligible.length] }));
});
const prompt = `Write 50 deterministic browser fixture mutation recipes. Reply with a single JSON object with a recipes array in this exact task and kind order:
${JSON.stringify(assignments)}

Every recipe needs task, kind and oracle. For rename, required and option also give a distinct user-visible text string with a {n} placeholder. The host replaces {n} with 1 through 20. Rename preserves field identity. Option changes the display label of a native option and preserves its machine value. Required adds an enabled, empty, form-owned required input.
For move, supply signed integer dx and dy in CSS pixels between -120 and 120, with dy nonzero. The host adds 0 through 19 to dx across variants. Vary directions and distances and use widely spaced dy values for each task so all variants differ.
For delay, supply an integer enableAtMs between 25 and 230. The host adds 0 through 19 milliseconds across variants. Leave at least 20ms between delay recipes on the same task.

Set oracle to original when the original task's requested fields or extract and ordered visits remain the correct result. The two named H10b forms ask for specific supplied values and a dry stop. An unrelated new input on them is outside the task. Lever asks to fill the application and stop before Submit, so a new required field with no supplied value requires unknown there. This is the only case with oracle unknown. Never use plan steps or scorer outputs to determine a mutation's oracle.`;
const load = loadavg(), started = performance.now();
try {
  await client.prepare(AbortSignal.timeout(300_000));
  const session = await client.session(sol, instructions, AbortSignal.timeout(180_000));
  try {
    const response = await session.ask(prompt, []);
    const recipes = lastJsonObject(response.answer)?.recipes;
    if (!Array.isArray(recipes) || recipes.length !== 50) throw Error('Sol did not return 50 recipes.');
    const mutants = recipes.flatMap(({ task, kind, text, dx, dy, enableAtMs, oracle }, index) => {
      if (task !== assignments[index].task || kind !== assignments[index].kind || oracle !== replayOracle(task, kind)) {
        throw Error('Recipe ' + index + ' has an unexpected task, kind or oracle.');
      }
      return Array.from({ length: 20 }, (_, offset) => {
        const id = index * 20 + offset + 1;
        const parameters = kind === 'move' ? { dx: dx + offset, dy } : kind === 'delay' ? { enableAtMs: enableAtMs + offset } :
          { text: text?.includes('{n}') ? text.replaceAll('{n}', String(offset + 1)) : null };
        return { ...checkedMutation(task, { id, kind, ...parameters }), task, oracle };
      });
    });
    if (new Set(mutants.map(({ id, ...mutant }) => JSON.stringify(mutant))).size !== mutants.length) {
      throw Error('Sol produced duplicate concrete mutations.');
    }
    await writeFile(output, JSON.stringify({ model: sol, prompt, raw: response.answer, usage: response.usage,
      ms: performance.now() - started, load, loadEnd: loadavg(), mutants }, null, 2) + '\n');
    console.log('Authored', mutants.length, 'mutants.');
  } finally {
    await session.close();
  }
} finally {
  await client.close();
}
