# MiniWoB++ benchmark

Use the Farama checkout and revision in [sample.json](sample.json). Recreate the sample with `node bench/miniwob/sample.mjs /path/to/miniwob-plusplus`. The generator ranks official task IDs by a seeded SHA-256 within each task category. It commits the task list before a scored run. All four models get the same three episode seeds.

Install the pinned checkout in a Python environment, run `npm ci` in Hopper and install Hopper's Playwright Chromium. The worker requires Linux user and network namespaces and `ip` from iproute2. It serves Farama's HTML through a proxy inside a loopback-only namespace. The model provider runs in the parent process. The worker gives it the seven Hopper MCP tools and keeps the reward globals on the scoring side.

```sh
uv venv /path/to/miniwob-venv
uv pip install --python /path/to/miniwob-venv/bin/python /path/to/miniwob-plusplus
HOPPER_AGENT_LOCAL_URL=http://127.0.0.1:18081 node bench/miniwob/run.mjs \
  --checkout /path/to/miniwob-plusplus --python /path/to/miniwob-venv/bin/python \
  --out /path/to/results --parallel 2 \
  --model codex:gpt-6-luna --model codex:gpt-6.2-sol \
  --model claude:claude-opus-5-5 --model local:Qwen3-4B-Instruct-2507-Q4_K_M
node bench/miniwob/summary.mjs /path/to/results
```

The worker seeds and starts the episode in Farama test mode when the model first calls a tool. It gives each page 120 seconds and each model 15 tool calls. This replaces Farama's native episode time limits. Farama's Python binary reward processor scores the page's raw reward. The worker keeps the raw reward, the time-adjusted reward and the reason in the receipt. A tool call counts as one step even when it contains a batch of browser actions.

A cold trial starts with a new Hopper store. A warm trial starts a fresh browser and model session with the matching cold trial's Hopper store. Hopper keeps any cache entries it wrote during the cold trial. Neither pass loads saved skills. Public MiniWoB++ tasks may have appeared in model training data.

Repeat the run with the same arguments after interruption. The runner skips saved receipts. Add `--retry-infrastructure` to retry trials that have no score. `--smoke` runs one unscored click task in a separate results directory. Set `HOPPER_HOME` to a receipt's state directory when opening the dashboard for its trace.
