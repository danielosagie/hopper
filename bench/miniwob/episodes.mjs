import { episodeBatch as batch } from '../episodes.mjs';
import { agentTools } from '../../cli/mcp.mjs';
import { submissionFields } from '../reliability/outcome.mjs';

export const episodeMaxMs = 120000;
export const maxToolCalls = 15;
export const batchSize = 25;

function tool(name, description, properties = {}) {
  return { name, description, inputSchema: { type: 'object', properties, additionalProperties: false } };
}

export const benchmarkTools = [
  tool('bench_next', 'Open the next MiniWoB++ episode and return its instruction and first view.'),
  tool('bench_submit', 'End the episode. Report done when complete or give the stop status and reason.', submissionFields),
  ...agentTools,
];
export function episodeBatch({ judge, limitMs = episodeMaxMs, ...options }) {
  return batch({
    tools: benchmarkTools, limitMs, maxToolCalls, ...options,
    async evaluate(metadata, episodeMs) {
      const binaryReward = await judge.score(metadata);
      return { score: Number(binaryReward === 1), evaluation: { ...metadata, binaryReward, episodeMs } };
    },
  });
}
