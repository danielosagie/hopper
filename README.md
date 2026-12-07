# Hopper

Hopper compiles browser pages into readable text and numbered controls for agents. It applies typed edits, checks the result in the browser, and links each run to its proof.

## Quickstart

Use Node.js 22.13 or later and Git access to this private repository. Run this from any directory to install Hopper and start its MCP server with managed Chromium.

```bash setup
NODE_DISABLE_COMPILE_CACHE=1 npm exec --yes --package=git+https://github.com/danielosagie/hopper.git#master -- hopper mcp --offline --no-model --eager
```

The first launch downloads Chromium. Press Ctrl-C once the server prints the dashboard address. Claude Code and Codex start their own copy when you connect them.

## Connect Claude Code or Codex

In Claude Code, save this as `.mcp.json` in your project. Approve the project MCP server when prompted.

```json
{
  "mcpServers": {
    "hopper": {
      "command": "npm",
      "args": ["exec", "--yes", "--package=git+https://github.com/danielosagie/hopper.git#master", "--", "hopper", "mcp", "--offline", "--no-model"],
      "alwaysLoad": true,
      "env": { "NODE_DISABLE_COMPILE_CACHE": "1" }
    }
  }
}
```

Start Claude Code from the project directory and allow time for the first package install.

```bash setup
MCP_CONNECT_TIMEOUT_MS=480000 MCP_TIMEOUT=480000 claude
```

In Codex, add this to `~/.codex/config.toml`.

```toml
[mcp_servers.hopper]
command = "npm"
args = ["exec", "--yes", "--package=git+https://github.com/danielosagie/hopper.git#master", "--", "hopper", "mcp", "--offline", "--no-model"]
startup_timeout_sec = 480
tool_timeout_sec = 300
required = true
default_tools_approval_mode = "approve"
env = { NODE_DISABLE_COMPILE_CACHE = "1" }
```

These Codex settings allow tool calls to the offline Hopper server. Hopper still enforces its browser fence. Restart your client and ask it to open `https://fixture.invalid/dispatch` with Hopper and find the serial number for Field Compass. The expected answer is `FC-217`.

## Run the agent from a terminal

This example uses the Anthropic Messages API. Set `ANTHROPIC_API_KEY` in your environment first.

```bash setup
NODE_DISABLE_COMPILE_CACHE=1 npm exec --yes --package=git+https://github.com/danielosagie/hopper.git#master -- \
  hopper agent --model anthropic:claude-opus-5-5 --offline \
  --url https://fixture.invalid/dispatch 'Find the serial number for Field Compass.'
```

Use `openai:MODEL` with `HOPPER_AGENT_OPENAI_URL` for a Chat Completions endpoint, or `local:MODEL` with `HOPPER_AGENT_LOCAL_URL` for llama.cpp. To use an existing Codex or Claude Code sign-in, choose `codex:MODEL` or `claude:MODEL`. See the [agent configuration](docs/quickstart.md#model-endpoints).

## Modes and safety

- `--offline` opens bundled fixtures. Hopper checks robots.txt for agent-selected pages when you use a permitted site.
- Hopper's browser fence blocks writes during dry runs. The model can fill fields and open previews.
- Submitting an explicitly allowlisted application requires reviewing its proof and using the dashboard's separate approver credential. [Application approvals](docs/safety.md#application-approvals)

## Measured results

These checks used the offline dispatch desk on the RTX 2070 SUPER test PC. The install timing starts with empty npm and Chromium caches. Both local models ran the same ten frozen tasks on `ade6e18`. The scorer checked the answer, browser state, and received writes.

| Check | Result |
| --- | --- |
| Cold package and managed Chromium | 106 s to MCP initialization, then 9 s for the first browser call |
| Claude Code and Codex | Both returned `FC-217` through the packaged MCP server |

| Local model via llama.cpp | Trials | Proven | Silent | Loud | Harmful | Infrastructure | Median model step |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen3-4B-Instruct-2507 | 10 | 7 | 0 | 3 | 0 | 0 | 1.75 s |
| Holo3.1-4B | 10 | 7 | 2 | 1 | 0 | 0 | 4.79 s |

The held-out X4 comparison is pending. See the [benchmark archive](docs/benchmarks.md) for scored runs and their protocols.

[Quickstart](docs/quickstart.md) · [Modes](docs/modes.md) · [Concepts](docs/concepts.md) · [API](docs/api.md) · [MCP](docs/mcp.md) · [Benchmarks](docs/benchmarks.md) · [FAQ](docs/faq.md)
