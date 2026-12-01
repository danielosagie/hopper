import Ajv from 'ajv';
import { desktopOps } from './source.mjs';
import { desktopReply } from './session.mjs';

const string = { type: 'string' };
const integer = { type: 'integer' };
const scalar = { type: ['string', 'number', 'boolean'] };
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const pointFields = { x: integer, y: integer };
export const desktopRegion = object({ ...pointFields, width: { ...integer, minimum: 1 }, height: { ...integer, minimum: 1 } }, ['x', 'y', 'width', 'height']);
const point = object(pointFields, ['x', 'y']);
const id = { ...integer, minimum: 1 };
const expect = object({ id, value: scalar, state: string, text: string }, ['id']);
const target = { type: 'string', const: 'desktop' };
const window = string;
export const desktopActionFields = { window, op: { enum: desktopOps }, id, at: point, key: string, value: scalar, dy: { type: 'number' }, expect };
export const desktopFields = {
  hopper_see: { target, focus: string, since: integer },
  hopper_act: { target, ...desktopActionFields },
  hopper_screenshot: { target, window, region: desktopRegion },
  hopper_desktop_done: { target, window, expect: { type: 'array', items: expect, minItems: 1, maxItems: 8 } },
  hopper_point: { target, window, label: { type: 'string', minLength: 1, maxLength: 180 }, id, region: desktopRegion, at: point },
};
const methods = { hopper_see: 'see', hopper_act: 'act', hopper_screenshot: 'screenshot', hopper_point: 'point', hopper_desktop_done: 'done' };
const required = { hopper_see: [], hopper_act: ['window', 'op'], hopper_screenshot: [], hopper_point: ['window', 'label'], hopper_desktop_done: ['window', 'expect'] };
const descriptions = {
  hopper_see: 'Read the desktop view. Use focus to filter it or since for changes.',
  hopper_act: 'Act on a numbered control using one of its listed actions. Fill replaces its complete text. Press sends a window shortcut with no control id.',
  hopper_screenshot: 'Capture the window, or specify a region in absolute pixels. The response gives the origin.',
  hopper_desktop_done: 'Check a completion claim against numbered native controls. A missing or contradicted fact returns unknown with a reason.',
  hopper_point: 'Find a native control by label or ground a label in a crop. With driving-model vision pass at in crop-relative pixels to give the control a number.',
};
const ajv = new Ajv({ strict: false });
export const desktopTools = Object.entries(desktopFields).map(([name, fields]) => ({
  name, description: descriptions[name], inputSchema: object(fields, required[name]),
}));
const validations = new Map(desktopTools.map(tool => [tool.name, ajv.compile(tool.inputSchema)]));

export function withDesktopTools(browser) {
  return [...browser.map(tool => desktopFields[tool.name] ? {
    ...tool,
    description: tool.description + ' For a configured desktop, set target to desktop. ' + descriptions[tool.name],
    inputSchema: { type: 'object', anyOf: [
      tool.inputSchema,
      object(desktopFields[tool.name], ['target', ...required[tool.name]]),
    ] },
  } : tool), { name: 'hopper_desktop_done', description: descriptions.hopper_desktop_done,
    inputSchema: object(desktopFields.hopper_desktop_done, ['target', ...required.hopper_desktop_done]) }];
}

export function desktopCall(session, name, args) {
  const validate = validations.get(name);
  if (!validate) throw Error('Choose a listed desktop tool.');
  if (!validate(args)) throw Error(validate.errors.map(({ instancePath, message, params }) =>
    [instancePath || name, message, params.additionalProperty].filter(Boolean).join(' ')).join('. '));
  return session.call(methods[name], args);
}

export async function desktopToolReply(session, name, args) {
  try { return desktopReply(await desktopCall(session, name, args)); }
  catch (error) {
    const { recover: next, candidates } = error;
    const recover = next && args.target === 'desktop'
      ? { ...next, arguments: { ...next.arguments, target: 'desktop' } } : next;
    return { ...desktopReply({ error: error.message, recover, candidates }), isError: true };
  }
}
