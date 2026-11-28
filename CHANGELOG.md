# Changelog

## 0.1.0

### Browser API and clients

- Added the authenticated `see`, `act`, `run`, and `extract` routes with proof, missing answers, timings, and dashboard links.
- Added TypeScript declarations, a typed Python SDK, and a stdio MCP server for Claude Code and Codex.

### Form runs and extraction

- Added compiled views with stable control IDs, typed edits, and browser read-back.
- Added dry multi-step form goals, schema-based extraction with node citations, cached mappings, and verified section repair.
- Added durable application queues with role ranking, checkpoints, and scoped shared answers.

### Browser modes and network controls

- Added disposable headless sessions, a dedicated Chromium profile, a supervised single-tab extension mode, and a hosted browser with an independent proxy.
- Added robots checks for agent-selected documents and bulk reads, browser write fences, and separate one-use approvals for registered loopback fixtures.
- Added value-free hosted binding and optional loopback model support.

### Vision and integrations

- Added checked canvas actions, map camera operations, reusable vision skills, and lead CSV export with per-value sources.
- Added Scout profile mapping and the Anorha tray emitter and learner launcher.

### Installation and docs

- Renamed Form Compiler to Hopper and retained the `fc` alias.
- Added the offline demo, runnable examples, and product docs. Moved lane reports and benchmark receipts into [research](research/README.md).
