import Ajv from 'ajv';
import { compact, renderRows } from '../../src/desktop/view.mjs';
import { readVisualRows } from '../../src/desktop/visual-view.mjs';

const string = { type: 'string' };
const integer = { type: 'integer' };
const scalar = { type: ['string', 'number'] };
const actionValue = { type: ['string', 'number', 'boolean'] };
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
  { window: integer, id: integer, op: { enum: ['click', 'fill', 'set', 'check', 'choose', 'expand', 'collapse', 'key', 'type', 'drag'] },
    value: actionValue, key: string, at: point, to: point, expect: expectation }, ['window', 'op']);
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
    { since: integer, limit: integer, focus: string, region, sheet: string, cell: string, paragraph: integer, slide: integer,
      detailFingerprint: string }),
  act, document,
  make('done', 'confirm', 'Check claimed visible facts in the focused window. Returns unknown and the reason when evidence disagrees.',
    { window: integer, expect: { type: 'array', minItems: 1, maxItems: 8, items: expectation } }, ['window', 'expect']),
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

const visualRefs = new WeakMap();
const firstVisualId = 1_000_000;

function visualState(bridge, view) {
  let state = visualRefs.get(bridge);
  if (!state || state.window !== view.window || state.revision !== view.revision) {
    state = { window: view.window, revision: view.revision, ids: new Map(), rows: new Map(),
      next: state?.next ?? firstVisualId };
    visualRefs.set(bridge, state);
  }
  return state;
}

async function scan(bridge, view, region, detect) {
  const { error, ...shot } = await bridge.call(region ? 'crop' : 'screenshot', { window: view.window, ...(region && { region }) });
  if (error) throw Error(error);
  const state = visualState(bridge, view);
  const rows = await detect(shot, (label, bounds) => {
    const key = JSON.stringify([label, bounds]);
    if (!state.ids.has(key)) state.ids.set(key, state.next++);
    return state.ids.get(key);
  });
  for (const row of rows) state.rows.set(row.id, { row, region });
  return rows;
}

async function visualReply(bridge, view, args, detect) {
  if (view.error || !view.window || (!args.region && (view.nodes > 2 || view.detail?.view || view.diff))) return desktopReply(view);
  try {
    const rows = await scan(bridge, view, args.region, detect);
    const focus = compact(args.focus).toLowerCase();
    const targets = rows.filter(row => !focus || row.label.toLowerCase().includes(focus));
    return desktopReply({ ...view, view: [view.view, renderRows(targets)].filter(Boolean).join('\n'),
      visual: { ...(targets.length ? { targets: targets.map(({ id, label, bounds }) => ({ id, label, bounds })) } :
        { reason: 'No labels were detected. Use a smaller region or request a screenshot for a shape.' }) } });
  } catch (error) {
    return desktopReply({ ...view, visual: { reason: error.message } });
  }
}

async function actOnVisual(bridge, args, detect, deadline) {
  const current = await bridge.call('observe', { nativeOnly: true, limit: 1 });
  const state = visualState(bridge, current);
  const saved = state.rows.get(args.id);
  if (current.window !== args.window || !saved || args.op !== 'click' || args.at || args.to) {
    return { error: `Visual control ${args.id} is unavailable. Read the current window or crop and use its new number.`,
      recover: { tool: 'hopper_desktop_see', arguments: {} } };
  }
  const rows = await scan(bridge, current, saved.region, detect);
  const row = rows.find(item => item.id === args.id);
  if (!row || performance.now() >= deadline) {
    return { error: `Visual control ${args.id} moved or the action expired.`,
      recover: { tool: 'hopper_desktop_see', arguments: saved.region ? { region: saved.region } : {} } };
  }
  state.rows.clear();
  const { id, ...action } = args;
  return bridge.call('act', { ...action, at: row.at, revision: current.revision });
}

async function recoverAction(bridge, definition, args, result) {
  if (!result.error || !['act', 'document'].includes(definition.method)) return result;
  if (definition.method === 'document' && /grid|range|exact text|paragraph/.test(result.error)) {
    const { cell, sheet, paragraph } = args;
    return { ...result, recover: { tool: 'hopper_desktop_see', arguments: { cell: cell?.split(':')[0], sheet, paragraph } } };
  }
  if (!/window|control|action/i.test(result.error)) return result;
  const view = await bridge.call('observe', { nativeOnly: true, limit: 25 }).catch(() => ({}));
  if (!view.window) return result;
  const menu = /Open (\d+) /.exec(result.error)?.[1];
  const recover = menu && view.window === args.window
    ? { tool: 'hopper_desktop_act', arguments: { window: view.window, id: Number(menu), op: 'click' } }
    : { tool: 'hopper_desktop_see', arguments: {} };
  return { ...result, recover, window: view.window, ...(view.view && { candidates: view.view }) };
}

export async function desktopCall(bridge, name, args, { deadline = Infinity, detect = readVisualRows } = {}) {
  const definition = byName.get(name);
  if (!definition) return desktopReply({ error: 'Choose a listed desktop tool.' });
  if (!definition.validate(args)) return desktopReply({ error: definition.validate.errors.map(({ instancePath, message, params }) =>
    [instancePath || name, message, params.additionalProperty].filter(Boolean).join(' ')).join('. ') });
  try {
    if (definition.method === 'script') return desktopReply(await scripted(bridge, args, deadline));
    const result = definition.method === 'act' && args.id >= firstVisualId
      ? await actOnVisual(bridge, args, detect, deadline)
      : await bridge.call(definition.method, args);
    if (definition.method === 'observe') {
      const { pid, ...view } = result;
      return visualReply(bridge, view, args, detect);
    }
    return desktopReply(await recoverAction(bridge, definition, args, result));
  } catch (error) {
    return desktopReply({ error: error.message });
  }
}
