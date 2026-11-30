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
const definitions = [
  make('see', 'observe', 'Read the focused window with stable numbered controls. Filter by label with focus, or pass since for changes.',
    { since: integer, limit: integer, focus: string, sheet: string, cell: string, slide: integer, detailFingerprint: string }),
  make('act', 'act', 'Use a visible numbered control before using pixels. Coordinates are absolute and must be inside the focused window. Expect may describe a change to verify.',
    { window: integer, id: integer, op: { enum: ['click', 'fill', 'set', 'key', 'type', 'drag'] },
      value: scalar, key: string, at: point, to: point, expect: expectation }, ['window', 'op']),
  make('document', 'document', 'Read or edit the focused LibreOffice document. Use cell for one cell, cells for a rectangular grid, and slide with op page to navigate Impress.',
    { window: integer, op: { enum: ['cell', 'cells', 'replace', 'save', 'page'] }, sheet: string, cell: string,
      slide: integer, value: scalar, values: { type: 'array', minItems: 1, maxItems: 80,
        items: { type: 'array', minItems: 1, maxItems: 30, items: scalar } }, find: string }, ['window']),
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

export async function desktopCall(bridge, name, args) {
  const definition = byName.get(name);
  if (!definition?.validate(args)) return desktopReply({ error: 'Check the desktop tool name and arguments.' });
  try {
    return desktopReply(await bridge.call(definition.method, args));
  } catch (error) {
    return desktopReply({ error: error.message });
  }
}
