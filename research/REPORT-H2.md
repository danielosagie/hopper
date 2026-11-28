# Hopper product docs and release

## Tree

- `README.md` starts with the four verbs, a fixture quickstart, and MCP setup.
- `docs/` has eight guides. `examples/` has ten runnable scripts and their fixture helpers.
- `research/` indexes the lane reports and holds the benchmark evidence under `research/evidence/`.
- `sdk/` holds the JavaScript and TypeScript client. `sdk/python/` holds the typed Python package and integration tests.
- `cli/`, `dashboard/`, `extension/`, `fixtures/`, `hosted/`, `integrations/`, `server/`, `src/`, and `test/` hold the runtime, fixtures, integrations, and tests.
- `LICENSE`, `CHANGELOG.md`, `package.json`, and `package-lock.json` identify the private release and its dependencies.

## Docs

The [quickstart](../docs/quickstart.md) runs the bundled forms, and [concepts](../docs/concepts.md) covers the compiled view, intents, browser proof, missing answers, cache, repair, and vision skills. The [API guide](../docs/api.md) generates its route signatures and response fields from the TypeScript declarations. The [MCP guide](../docs/mcp.md) covers both agent clients. [Browser modes](../docs/modes.md) covers headless, supervised attachment, the dedicated profile, and hosted Chromium. [Safety](../docs/safety.md) includes the threat model. [Benchmarks](../docs/benchmarks.md) links the measured results to their receipts, and the [FAQ](../docs/faq.md) covers operation and troubleshooting.

## Verification

The H3 branch merged at `65ce8b1a04b9bc12acb86b38a5fadc795668f493`. The merged tree and the release tree each passed all 131 tests with `node --test --test-concurrency=1 test/*.test.mjs`. The first merge test attempt hit file-selection and approval failures under host I/O pressure. The isolated serial rerun passed.

`npm run test:docs` passed all 25 checks. It ran 12 Markdown blocks and all ten scripts, including the installed CLI, the stdio MCP tool, the two-application background task, and a headed Chromium attachment. The attachment proved the v2 view and the dry field edit without releasing a write. The live flags use caller-provided URLs. Verification used bundled or loopback fixtures.

The Python integration tests passed both cases against the running service with the SDK installed from its wheel. They exercised all four verbs, a session refresh and close, browser read-back, extraction proof, the submit boundary, and the structured error envelope. The Python 3.11+ wheel built with `py.typed` and uses the standard library for HTTP.

## Release

The [v0.1.0 tag](https://github.com/danielosagie/hopper/tree/v0.1.0) marks the release commit. The npm manifest already declared 0.1.0. The Python SDK uses the same version. The release pins Playwright to 1.60.0 so a checkout install uses the Chromium version tested here.
