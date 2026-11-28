// Ask Claude Code for a product price or exercise the same MCP tool against a fixture.
import { facebookUrl } from '../fixtures/f8/demo.mjs';
import { liveUrl } from './lib/hopper.mjs';
import { claudeMcp, offlineMcp } from './lib/mcp.mjs';

const url = liveUrl();
const schema = { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] };
const result = url
  ? await claudeMcp('Use hopper_extract to read the price from ' + url + '. Use this schema: ' + JSON.stringify(schema))
  : await offlineMcp('hopper_extract', { url: facebookUrl, schema });
console.log(result);
