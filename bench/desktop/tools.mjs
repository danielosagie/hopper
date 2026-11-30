import Ajv from 'ajv';

const string = { type: 'string' };
const integer = { type: 'integer' };
const scalar = { type: ['string', 'number'] };
const point = { type: 'object', properties: { x: integer, y: integer },
  required: ['x', 'y'], additionalProperties: false };
const region = { ...point, properties: { ...point.properties, width: integer, height: integer },
  required: ['x', 'y', 'width', 'height'] };
const expectation = { type: 'object', properties: { id: integer, title: string, text: string,
  name: string, value: scalar, state: string }, additionalProperties: false };

export const tool = (name, description, properties = {}, required = []) => ({
  name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
});

export const groundTool = tool('hopper_desktop_ground',
  'Ask the local vision model to click a named target in a screenshot region up to 480 by 360. Use numbered controls first.',
  { window: integer, region, target: { type: 'string', minLength: 1, maxLength: 180 }, expect: expectation },
  ['window', 'region', 'target', 'expect']);

const make = (name, method, ...args) => ({ method, ...tool('hopper_desktop_' + name, ...args) });
const act = make('act', 'act', 'Use a visible numbered control before using pixels. Coordinates are absolute and must be inside the focused window. Expect may describe a change to verify.',
  { window: integer, id: integer, op: { enum: ['click', 'fill', 'set', 'key', 'type', 'drag'] },
    value: scalar, key: string, at: point, to: point, expect: expectation }, ['window', 'op']);
const document = make('document', 'document',
  'Read or edit the focused LibreOffice document. Calc cells writes a rectangular grid including formulas. Pass an A1 range such as B2:D10 to read or write it. Writer paragraphs applies a named style to a paragraph or range. Impress page navigates to a slide.',
  { window: integer, op: { enum: ['cell', 'cells', 'replace', 'save', 'page', 'paragraphs'] }, sheet: string, cell: string,
    paragraph: integer, endParagraph: integer, style: string, slide: integer, value: scalar,
    values: { type: 'array', minItems: 1, maxItems: 80, items: { type: 'array', minItems: 1, maxItems: 30, items: scalar } },
    find: string }, ['window']);
const scriptStep = definition => {
  const { window, ...properties } = definition.inputSchema.properties;
  return { ...definition.inputSchema, properties: { ...properties, tool: { const: definition.method } }, required: ['tool', 'op'] };
};
const definitions = [
  make('see', 'observe', 'Read the focused window with stable numbered controls. Filter by label with focus, or pass since for changes.',
    { since: integer, limit: integer, focus: string, sheet: string, cell: string, paragraph: integer, slide: integer,
      detailFingerprint: string }),
  act, document,
  make('run', 'script', 'Run up to six typed act or document steps in the current window. Include an expected change for clicks or keys. The script stops if a step fails verification or the window changes.',
    { window: integer, steps: { type: 'array', minItems: 1, maxItems: 6,
      items: { oneOf: [scriptStep(act), scriptStep(document)] } } }, ['window', 'steps']),
  make('screenshot', 'screenshot', 'See the focused guest window as an image. Add the returned x and y origin to pixel positions in the image.',
    { window: integer, region }, ['window']),
  make('files', 'files', 'List files and folders under the task home.', { path: string }),
  make('get_skill', 'skill_get', 'Read saved steps for the focused app. Omit name to list saved skills.', { name: string }),
  make('save_skill', 'skill_save', 'Save short steps for the focused app. Use labels in place of control numbers.',
    { name: string, steps: { type: 'array', items: string, minItems: 1, maxItems: 24 } }, ['name', 'steps']),
];
export const desktopTools = definitions.map(({ method, ...definition }) => definition);
const ajv = new Ajv({ strict: false });
const byName = new Map(definitions.map(row => [row.name, { ...row, validate: ajv.compile(row.inputSchema) }]));

export function desktopReply(result) {
  const { id, image, mimeType, ...data } = result;
  const content = [{ type: 'text', text: JSON.stringify(data) }];
  if (image) content.push({ type: 'image', data: image, mimeType: mimeType ?? 'image/png' });
  return { content, ...(result.error && { isError: true }) };
}

async function scripted(bridge, { steps, window }, deadline) {
  const results = [];
  for (const { tool, ...args } of steps) {
    if (performance.now() >= deadline) return { results, verified: false, stopped: 'deadline' };
    const result = await bridge.call(tool, { ...args, window }).catch(error => ({ error: error.message }));
    const { id, ...receipt } = result;
    results.push(receipt);
    if (result.verified !== true) return { results, verified: false, stopped: 'unverified' };
    if (result.window !== undefined && result.window !== window) {
      return { results, verified: false, stopped: 'window changed' };
    }
  }
  return { results, verified: true };
}

async function visualReply(bridge, view) {
  if (view.error || !view.window || (!/\bgimp\b/i.test(view.app + ' ' + view.title) &&
      (view.nodes > 2 || view.detail?.view || view.diff))) return desktopReply(view);
  const { image, mimeType, id, ...visual } = await bridge.call('screenshot', { window: view.window })
    .catch(error => ({ error: error.message }));
  return desktopReply({ ...view, visual, image, mimeType });
}

export async function desktopCall(bridge, name, args, { deadline = Infinity } = {}) {
  const definition = byName.get(name);
  if (!definition?.validate(args)) return desktopReply({ error: 'Check the desktop tool name and arguments.' });
  try {
    if (definition.method === 'script') return desktopReply(await scripted(bridge, args, deadline));
    const result = await bridge.call(definition.method, args);
    if (definition.method === 'observe') {
      const { pid, ...view } = result;
      return visualReply(bridge, view);
    }
    return desktopReply(result);
  } catch (error) {
    return desktopReply({ error: error.message });
  }
}
