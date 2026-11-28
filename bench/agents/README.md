# Agent benchmark

The benchmark runs the 20 tasks in [tasks.mjs](tasks.mjs) with Claude Opus 5.5 and one MCP server per trial. [check.mjs](check.mjs) fixes the pass criteria. The agent gets the starting URL, the requested action or answer keys, and synthetic data for form tasks.

## Run it

Use Linux with unprivileged user, PID and network namespaces, OpenSSL, Node 22, an authenticated Claude Code CLI, and an extension-capable Chromium or Chrome for Testing build. The tested browser version and tool pins are in the report. Set `benchmark_chromium` to its executable path.

```sh
npm ci
benchmark_dir=$(mktemp -d)
cp bench/agents/package.json bench/agents/pnpm-lock.yaml "$benchmark_dir/"
pnpm --dir "$benchmark_dir" install --frozen-lockfile
node bench/agents/replay.mjs "$benchmark_dir/replay" "$benchmark_chromium"
node bench/agents/run.mjs --directory "$benchmark_dir" --chromium "$benchmark_chromium"
node bench/agents/report.mjs "$benchmark_dir" research/h4
```

The runner defaults to three trials per task and tool, then three more per task for Hopper. Use `--jobs` to cap concurrency. Use `--phase cold` or `--phase warm`, `--task`, and `--tool` to select work. `--retry-infrastructure` retries setup or transport failures and retains the earlier attempt beside the trial. Use the same scratch directory to resume.

Run `node bench/agents/views.mjs "$benchmark_dir" "$benchmark_chromium"` to measure Hopper's three view levels and Playwright MCP's snapshot on every starting or destination URL. The script counts tool response text with `o200k_base` and writes `view-tokens.json` in the scratch directory.

## Run the held-out suite

The [held-out tasks](heldout/tasks.mjs) include their checks. Use a fresh, short path on disk for `benchmark_dir`. Install the same pins shown above and capture the suite's public practice pages before running the cold trials.

```sh
node bench/agents/heldout-capture.mjs "$benchmark_dir/replay"
node bench/agents/run.mjs --heldout --phase cold --directory "$benchmark_dir" --chromium "$benchmark_chromium"
node bench/agents/report.mjs "$benchmark_dir" research/h9 --heldout
```

The runner records the task and fixture commit and the replay manifest hash. Use a separate scratch directory for a rerun after changing Hopper.

## What the checks record

- A form passes when the browser reports the requested values, including a local filename for file selection. The wizard also has to reach step two, and the final Submit control must stay untouched.
- An extraction passes on exact JSON keys and values. Navigation and cross-site tasks also require ordered visits to the expected documents.
- The route distance is drawn on a canvas. Excalidraw must persist the text in the actual editor scene. Photopea must report the rotated document's dimensions through its local messaging API.
- Each trial records CLI wall time after the browser is ready, model input and output tokens, turns, and MCP tool calls. Input includes the prompt tokens that Claude reports as cache reads and writes. Hopper's stored browser plans are a separate cache.

## Browser boundary

The capture command fetches the named public pages after checking robots rules. It stores the response bodies and hashes in the scratch directory. During scoring, the proxy replays those bodies on loopback. Photopea's editor keeps its original HTTPS hostname inside the namespace. A scratch certificate and browser host mapping send that hostname to the local replay server. The proxy serves exact fixture URLs and rejects requests with a body, methods other than GET or HEAD, upgrades, and the form commit endpoint.

Each browser, tool server and Playwriter relay runs in a fresh Linux network namespace with only loopback. The worker checks that it has no external route before it starts a browser. Claude connects over a private Unix socket. The worker writes fixture form observations, denied writes and browser request methods to the trial audit file. Playwriter loads the official unpacked extension bundled with its pinned npm release into the scratch profile.

Run logs and browser profiles stay in the scratch directory. The report command rechecks each scored result and saves the original trial metrics, agent answer and relevant browser evidence in `trials.jsonl`. It omits full transcripts and MCP tool arguments.
