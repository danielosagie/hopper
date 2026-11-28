# Hopper

Hopper compiles browser pages into readable text and numbered controls for agents. It applies typed edits, checks the result in the browser, and links each run to its proof.

## Quickstart

From this private checkout on Node.js 22.13 or later, install Hopper and start the fixture server. The first start downloads Chromium if it is absent.

```bash install
npm install -g --install-links .
```

```bash serve
hopper serve --offline --no-model
```

In a second terminal at the checkout:

```bash
hopper see https://fixture.invalid/wizard
hopper run 'Open the first Engineer job at this company, fill the application with this profile, stop before submit.' \
  --url https://jobs.lever.co/f8-fixture --data examples/lib/profile.json
```

Run the example scripts from a checkout with `npm ci` complete.

| Verb | Example |
| --- | --- |
| `see` | `hopper see https://fixture.invalid/wizard` |
| `act` | `node examples/fill-dry.mjs` fills Title. |
| `run` | `node examples/multi-step.mjs` stops at Submit application. |
| `extract` | `node examples/extract-product.mjs` reads a numeric price. |

## Use it from Claude Code or Codex

- `claude mcp add hopper -- hopper mcp`
- `codex mcp add hopper -- hopper mcp`

## Modes and safety

[Headless, attach a tab, dedicated profile, and hosted](docs/modes.md).

- Hopper checks robots.txt for agent-selected pages and bulk reads.
- Dry runs stop before submit and block browser writes.
- The dashboard can submit an explicitly allowlisted application after you review its proof and enter the separate approver credential. [Application approvals](docs/safety.md#application-approvals)

[Quickstart](docs/quickstart.md) · [Concepts](docs/concepts.md) · [API](docs/api.md) · [MCP](docs/mcp.md) · [Benchmarks](docs/benchmarks.md) · [FAQ](docs/faq.md)
