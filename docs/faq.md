# FAQ

## Why did Hopper stop at submit?

`run` ends at the submit boundary. Review the trace to see verified values and missing answers. Only registered loopback fixtures allow an approved submit through the separate fixture flow. [Threat model](safety.md#approval-fixtures)

## Do I need a model?

Rules and cached mappings handle the bundled fixtures. Use a loopback model for unfamiliar labels, navigation, or extraction. Run `hopper model pull` to download and verify the default GGUF. Start `llama-server` with the downloaded file on loopback. Point Hopper at it with `hopper serve --model-url http://127.0.0.1:8080` or set `HOPPER_MODEL_URL` for MCP.

For hosted binding only, set `HOPPER_MODEL=openai`, `HOPPER_OPENAI_URL`, and `HOPPER_OPENAI_MODEL` for a JSON Schema capable endpoint. Set `HOPPER_OPENAI_API_KEY` if it requires a key. For Anthropic, set `HOPPER_MODEL=anthropic` and `ANTHROPIC_API_KEY`. The hosted adapters receive labels observed before editing, field keys, and value types.

## Why did the page or a field fail?

Check the error's `fix` and the run trace. Hopper stops at sign-in and verification gates. A site can block a page or feed in robots.txt. A picker may need a network lookup that its browser mode blocks. Use the page's original wording and choices to resolve missing answers.

## Where does Hopper store state?

`HOPPER_HOME` overrides the default at `${XDG_STATE_HOME:-~/.local/state}/hopper`. The directory holds SQLite, tokens, traces, and screenshots. Protect it and its backups. Hopper migrates the old `form-compiler` state directory when the new directory is absent.

## Does the old API still work?

The `fc` executable, `createClient`, and v1 routes remain available. In Bash, `env fc` bypasses the shell built-in. Hopper prefers `HOPPER_*` variables and prints a deprecation notice when it reads `FC_*`.

## How do I run the docs and examples tests?

Install the Chromium bundle with `npx playwright install chromium`. Set up the [Linux attach prerequisites](modes.md#attach-a-tab) and Python 3.11 or later. Use `npm run test:docs` from the checkout to exercise the snippets, all ten examples, and the Python integration tests against local fixtures.
