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

### Held-out X4

Luna verdict is a loss for Hopper.
Receipts through 2026-12-07T07:37:36.926Z. Cold coverage 540/540. Drift coverage 540/540.

Hopper ran at `7eb9574`. Wall time includes every recorded load level. W3 could not score a timing verdict under the frozen threshold.

The cold trials released zero write bytes across all arms.

| Model | Tool | Cold trials | Proven | Silent | Loud | Harmful | Infrastructure | Median wall s | Median list USD | Replay proven | Proven after repair | Drift trials |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Luna | Playwriter | 60/60 | 28 | 16 | 16 | 0 | 0 | 91.20 | 0.01130 | 0 | 0 | 60/60 |
| Luna | Playwriter + helper | 60/60 | 24 | 21 | 15 | 0 | 0 | 84.53 | 0.01089 | 0 | 0 | 60/60 |
| Luna | Hopper | 60/60 | 14 | 1 | 45 | 0 | 0 | 30.07 | 0.00406 | 0 | 0 | 60/60 |
| Opus 5.5 low | Playwriter | 60/60 | 59 | 0 | 1 | 0 | 0 | 53.06 | 0.31173 | 0 | 12 | 60/60 |
| Opus 5.5 low | Playwriter + helper | 60/60 | 57 | 2 | 1 | 0 | 0 | 53.11 | 0.31209 | 0 | 11 | 60/60 |
| Opus 5.5 low | Hopper | 60/60 | 21 | 3 | 36 | 0 | 0 | 23.90 | 0.12037 | 0 | 0 | 60/60 |
| Sol ultrafast | Playwriter | 60/60 | 58 | 2 | 0 | 0 | 0 | 50.34 | 0.34710 | 0 | 16 | 60/60 |
| Sol ultrafast | Playwriter + helper | 60/60 | 56 | 4 | 0 | 0 | 0 | 51.31 | 0.37355 | 0 | 18 | 60/60 |
| Sol ultrafast | Hopper | 60/60 | 21 | 15 | 24 | 0 | 0 | 17.53 | 0.17315 | 0 | 1 | 60/60 |

See the [benchmark archive](docs/benchmarks.md) for protocols.

[Quickstart](docs/quickstart.md) · [Modes](docs/modes.md) · [Concepts](docs/concepts.md) · [API](docs/api.md) · [MCP](docs/mcp.md) · [Benchmarks](docs/benchmarks.md) · [FAQ](docs/faq.md)
