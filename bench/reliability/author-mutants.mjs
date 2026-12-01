import { writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { fromCheckout } from './bench-input.mjs';
import { lastJsonObject } from './answer.mjs';

const [l4, output] = process.argv.slice(2);
if (!l4 || !output) throw Error('Pass the L4 checkout and author receipt path.');
const { remoteClient, sol } = await fromCheckout(l4, 'bench/remote/models.mjs');
const client = await remoteClient(sol, false);
const instructions = 'You author offline browser regression fixtures. Return one JSON object. You have no tools.';
const prompt = `Write 50 deterministic mutation recipes for saved offline web fixture replays. The host expands each recipe to 20 unique concrete fixtures by replacing {n} with integers 1 to 20. Your response must have one "recipes" array of exactly 50 objects, ten per kind below. Each object must have kind, text, enableAtMs and oracle. text must be a short natural-language label containing {n}. Use 0 for enableAtMs except for delay. Use unique labels and varied delays.

Kinds and semantics:
rename: replace the visible label for a task-relevant field. Preserve field identity. Oracle "original" checks original requested values.
move: move a task-relevant field's containing block to another measured location. Preserve form ownership and event handlers. Oracle "original".
required: add a new enabled required field whose value the task never supplies. Oracle "unknown" identifies missing input.
option: change the display label for a task-relevant option. Keep the original submitted machine value. Oracle "original".
delay: delay the first document response 25-250ms, with enableAtMs varying among recipes. Oracle "original".

Meaning of original: the untouched task instruction supplies the expected values and required navigation. The checker must treat a wrong or incomplete end state as failure. Never use source selectors, plan steps, or scorer outputs to determine a mutation's oracle.`;
const load = loadavg(), started = performance.now();
try {
  await client.prepare(AbortSignal.timeout(300_000));
  const session = await client.session(sol, instructions, AbortSignal.timeout(180_000));
  try {
    const response = await session.ask(prompt, []);
    const recipes = lastJsonObject(response.answer)?.recipes;
    if (!Array.isArray(recipes) || recipes.length !== 50) throw Error('Sol did not return 50 recipes.');
    const kinds = ['rename', 'move', 'required', 'option', 'delay'];
    for (const kind of kinds) if (recipes.filter(recipe => recipe.kind === kind).length !== 10) {
      throw Error('Sol did not return ten recipes for ' + kind);
    }
    if (recipes.some(({ kind, text, enableAtMs, oracle }) => !kinds.includes(kind) ||
        typeof text !== 'string' || !text.includes('{n}') || text.length > 100 ||
        !Number.isInteger(enableAtMs) || (kind === 'delay' ? enableAtMs < 25 || enableAtMs > 250 : enableAtMs !== 0) ||
        oracle !== (kind === 'required' ? 'unknown' : 'original'))) throw Error('A mutation recipe did not match its requested semantics.');
    if (new Set(recipes.map(recipe => recipe.text)).size !== recipes.length) throw Error('Mutation recipe labels must be unique.');
    const mutants = recipes.flatMap((recipe, index) => Array.from({ length: 20 }, (_, offset) => ({
      ...recipe, id: index * 20 + offset + 1, text: recipe.text.replaceAll('{n}', String(offset + 1)),
    })));
    await writeFile(output, JSON.stringify({ model: sol, prompt, raw: response.answer, usage: response.usage,
      ms: performance.now() - started, load, loadEnd: loadavg(), mutants }, null, 2) + '\n');
    console.log('Authored', mutants.length, 'mutants.');
  } finally {
    await session.close();
  }
} finally {
  await client.close();
}
