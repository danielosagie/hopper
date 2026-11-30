# MiniWoB++ benchmark

Use the Farama checkout and revision in [sample.json](sample.json). Recreate the sample with `node bench/miniwob/sample.mjs /path/to/miniwob-plusplus`. The generator ranks official task IDs by a seeded SHA-256 within each task category. All models get the same three episode seeds.

Install the pinned checkout in a Python environment, run `npm ci` in Hopper and install Hopper's Playwright Chromium. The worker requires Linux user and network namespaces and `ip` from iproute2. It serves Farama's HTML through a proxy inside a loopback-only namespace. Model providers run outside that namespace.

```sh
uv venv /path/to/miniwob-venv
uv pip install --python /path/to/miniwob-venv/bin/python /path/to/miniwob-plusplus
HOPPER_AGENT_LOCAL_URL=http://127.0.0.1:18081 node bench/miniwob/run.mjs \
  --checkout /path/to/miniwob-plusplus --python /path/to/miniwob-venv/bin/python \
  --out /path/to/results --parallel 2 --retry-infrastructure \
  --model codex:gpt-6-luna --model codex:gpt-6.2-sol \
  --model claude:claude-opus-5-5 --model local:Qwen3-4B-Instruct-2507-Q4_K_M
node bench/miniwob/summary.mjs /path/to/results
```

Each batch runs up to 25 episodes in one model session. Only the private benchmark MCP connection lists `bench_next` and `bench_submit`. The first tool starts a fresh browser context on the next task and seed and returns the instruction and first view. The second stops the clock and closes the context. The clock also stops at 120 seconds, when the server records the result on its own. Each episode allows 15 Hopper tool calls. A call with several browser actions counts once. The worker sends Farama's page reward metadata to the pinned Python binary reward processor. The optional answer is saved for inspection.

Hopper's loop for local and OpenAI-compatible providers uses the same episode server. It starts each episode with that episode's instruction and view. Codex and Claude keep their history until the batch ends. Batch receipts record CLI startup and time to the first episode request. Use `--startup-seconds` to set the allowance for the first request. The default is 30 minutes. The llama.cpp server already runs when Hopper starts a local batch.

Codex uses `~/.codex-bench`. Set up its `auth.json` as a symlink to your existing Codex credentials. The benchmark MCP configuration comes from command-line overrides.

Cold trials use a new Hopper store. Warm trials use each matching cold trial's store with a fresh context. Neither pass loads saved skills. The runner stops a local model after 50 cold scores if its success rate is under 5%. It checks host load and swap at five-minute intervals before opening episodes. It pauses new work above 40 for one-minute load or 90% for swap use.

Use one runner per model in an output directory. Repeat the command after an interruption to resume from scored receipts. Use `--retry-infrastructure` to retry saved attempts with a null score. The runner preserves those attempts when it saves a replacement. Keep the full `--model` list and add one or more `--only-model` values to resume specific models. Use `--smoke` with a separate output directory to check two seeds of an unscored click task. Set `HOPPER_HOME` to a receipt's state directory to inspect its Hopper runs.
