# Hopper API, MCP and installation

## Four verbs

Use `createHopper({ token, baseUrl })` from the `hopper` package. The four v2 HTTP routes take the local bearer token and return `ok`, `data`, `proof`, `needs`, `run`, `timings` and `error`. The package includes TypeScript declarations. The v1 client, routes, dashboard and separate fixture approval flow remain available. [API guide](../docs/api.md)

```js
const page = await hopper.see('https://fixture.invalid/wizard');

await hopper.act(page.data.sessionId, [
  { op: 'fill', id: 1, value: 'Linen shirt' },
]);

await hopper.run('Open the first Engineer job at this company, fill the application with this profile, stop before submit.', {
  url: 'https://jobs.lever.co/f8-fixture',
  data: { first: 'Taylor', last: 'Fixture', email: 'test@example.com', website: 'https://example.com', sponsor: 'No' },
  stopAt: 'submit',
});

await hopper.extract('https://fixture.invalid/item/100', {
  type: 'object',
  properties: { price: { type: 'number' } },
  required: ['price'],
});
```

`see` returns text and stable control IDs for the open session. `act` returns the diff and browser read-back. `run` records navigation and field proof and stops at the submit control. Give it job-board `sources` and an application `limit` to start a background run. `extract` ties each extracted value to a page node and a JSON pointer.

## MCP

```sh
claude mcp add hopper -- hopper mcp
codex mcp add hopper -- hopper mcp
```

Counts use `o200k_base` on the argument JSON and the returned text. They exclude protocol and tool definitions. Run IDs account for small differences between calls. [Measurement data](evidence/h1/mcp-measurements.json)

| Tool | Offline operation | Input tokens | Output tokens |
| --- | --- | ---: | ---: |
| `hopper_see` | Compile the listing wizard | 10 | 118 |
| `hopper_act` | Fill and prove the listing title | 42 | 92 |
| `hopper_run` | Fill the two-step application through the submit boundary | 75 | 105 |
| `hopper_extract` | Read the listing price | 31 | 100 |
| `hopper_runs` | List the three recorded runs | 5 | 219 |

Claude Code ran `claude -p --model claude-opus-5-5` in a scratch directory with Hopper as its only MCP server. `hopper_extract` returned 45 from page text `$45.00` at `/price`. `hopper_run` proved five fields and stopped at **Submit application** on the second step. Both calls returned dashboard links. The service audit test independently confirmed zero submit clicks, submissions and released writes. [Claude Code transcript](evidence/h1/claude.jsonl)

Codex accepted the Hopper stdio configuration in `codex mcp get`. `codex exec -m gpt-6.2-sol` stalled during local state startup. One run reported a SQLite storage error. A retry with fresh database storage logged errors reading existing rollout files and timed out after 120 seconds without an MCP call. [Resolved configuration](evidence/h1/codex-config.json) · [Attempt notes](evidence/h1/codex.stderr)

## Installation and startup

A newly created Linux user installed `npm pack` output with Node.js 22.23.3 into an empty global prefix. Hopper downloaded Chromium Headless Shell and FFmpeg into an empty cache. The first `see` returned `$45.00` and verified browser safety. The health endpoint reported the model was disabled. The download and startup to the first `see` took 71.876 seconds. The offline demo then completed extraction, navigation, the two-step fill and cache replay with zero model calls. Every file in the tarball matched the checkout. [Install transcript](evidence/h1/clean-install.log) · [Package](evidence/h1/hopper-0.1.0.tgz)

With Chromium installed, five fresh Hopper processes reached the first MCP `see` in 949, 991, 1,022, 939 and 951 ms. The median was 951 ms. Each run started a new browser and state directory. The checkout and browser cache were on this PC's temporary in-memory filesystem during the measurement. [Startup measurements](evidence/h1/mcp-measurements.json)

The unscoped npm name `hopper` resolves to another project. Install this private checkout with `npm install -g --install-links .` or install the tarball. Historical benchmark cache imports use files from the checkout. The tarball loads existing SQLite state and uses rules for new installs. [Install guide](../README.md#quickstart)

`hopper model pull` downloaded 2,497,281,120 bytes to the XDG cache and verified the published SHA-256 before installing the file. The default run uses rules and cached mappings. A loopback model can interpret unfamiliar navigation goals and extraction layouts. The hosted binding adapters only accept value-free requests built from pre-edit labels, keys and types. Both adapter tests checked the outgoing request body. [Model download](evidence/h1/model-pull.log) · [Weights and checksum](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/blob/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf) · [Model guide](../docs/faq.md#do-i-need-a-model)

## Errors

The tests checked 22 paths for the HTTP status, error code, one-line message and one-line fix. [Test output](evidence/h1/full-tests.log)

| Request | HTTP | Code | Fix |
| --- | ---: | --- | --- |
| Missing source | 400 | `invalid_request` | Provide one URL or sessionId. Use adapter and keepOpen only with a URL. |
| Non http url | 400 | `invalid_request` | Provide an HTTP or HTTPS URL without credentials. |
| Url credentials | 400 | `invalid_request` | Provide an HTTP or HTTPS URL without credentials. |
| Two sources | 400 | `invalid_request` | Provide one URL or sessionId. Use adapter and keepOpen only with a URL. |
| Forbidden destination | 400 | `invalid_request` | Provide a permitted read-only page URL. |
| Offline url denial | 403 | `offline_only` | Use a bundled fixture URL or restart Hopper without --offline. |
| Unknown session | 404 | `not_found` | Open a session with see and use its new ID. |
| Missing act session | 400 | `invalid_request` | Provide the sessionId returned by see. |
| Unknown act session | 404 | `not_found` | Open a session with see and use its new ID. |
| Missing extraction schema | 400 | `invalid_request` | Provide a JSON Schema up to 16,000 characters. |
| Unsupported schema | 400 | `invalid_request` | Use explicit JSON Schema types and named properties for extraction. |
| Missing required value | 200 | `extraction_incomplete` | Check the schema against the visible fields. Configure a local model for fields that rules cannot map. |
| Missing goal | 400 | `invalid_request` | Provide a goal with 1 to 500 characters. |
| Changed stop boundary | 400 | `invalid_request` | Set stopAt to "submit". |
| Unsafe upload | 400 | `invalid_request` | Select a synthetic fixture for resume. |
| Invalid task limit | 400 | `invalid_request` | Set limit between 1 and 40 applications. |
| Unknown verb | 404 | `not_found` | Check the URL or ID and try again. |
| Wrong method | 404 | `not_found` | Check the URL or ID and try again. |
| Invalid json | 400 | `invalid_request` | Provide a JSON object. |
| Oversize body | 413 | `request_too_large` | Send a JSON body smaller than 256 KiB. |
| Invalid token | 401 | `unauthorized` | Read the local token file and send its contents as a bearer token. |
| Legacy direct submit | 403 | `submit_disabled` | Use run to stop at the submit control for review. |

## Tests and push

The full serial suite passed 130 of 131 tests on the final source. One approval test hit its 15-second timeout and passed on an isolated rerun. All 131 tests passed across those runs. A strict NodeNext TypeScript check compiled a consumer of all four verbs. [Full suite](evidence/h1/full-tests.log) · [Approval rerun](evidence/h1/approval-recheck.log) · [Safety checks](evidence/h1/safety-rechecks.log)

Pushed `75c16c9d1f67857d349ebb330a5a11335a6b9e88` to `origin/master` and confirmed the remote branch SHA.
