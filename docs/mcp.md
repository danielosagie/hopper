# MCP

Install Hopper first. Add the stdio command in Claude Code with `claude mcp add hopper -- hopper mcp` or in Codex with `codex mcp add hopper -- hopper mcp`. Append `--offline --no-model` for fixture-only calls. For example, ask the agent to call `hopper_extract` on `https://fixture.invalid/item/100` with a required numeric `price`.

| Tool | Use |
| --- | --- |
| `hopper_see` | Read a URL or session. Set `keepOpen: false` for a one-off read. |
| `hopper_act` | Apply typed edits to the session from `hopper_see`. |
| `hopper_run` | Follow a goal and stop at submit, or queue a task with `sources` and `limit`. |
| `hopper_extract` | Use JSON Schema to read values with node proof. |
| `hopper_runs` | List recent run links or check a run by ID. Set `task: true` to check a background task. |

Hopper starts the service on the first tool call. It prints the dashboard URL to stderr. To keep the dashboard running after the agent exits, start `hopper serve` and set `HOPPER_URL` in the MCP process environment. Set `HOPPER_HOME` to the server's state directory if it differs from your default. With `--offline`, MCP starts its own fixture service.

Tool results include compiled text or proof summaries and links to full runs. The agent client receives the page text and tool arguments you give it. Start with synthetic data when trying a hosted agent client.

From a checkout with `npm ci` complete, exercise the stdio tool without an agent account. Pass `--live URL` to the example to use your authenticated Claude Code CLI with a temporary MCP configuration.

```bash
node examples/claude-mcp.mjs
```
