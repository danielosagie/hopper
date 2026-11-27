# Form compiler

The compiler takes a page URL and supplied values, exposes numbered controls, runs a six-action plan, and returns a JSON receipt. It uses a new headless Chromium context for each run.

```sh
npm ci
npx playwright install chromium --only-shell
npm test
npm run bench -- --mode=local,opus,cache
```

The checked-in corpus is the measured set. `npm run discover` samples new public postings and replaces the manifest. The benchmark resumes from the receipts in `evidence/runs` and counts visits in `evidence/load-budget.jsonl`. Choose a subset with `--only=offline,custom`. `FC_EVIDENCE` changes the output directory. The load ledger remains shared. Chromium uses Playwright's headless shell. `FC_CHROMIUM` selects another local Chromium executable.

The local backend expects llama.cpp build `b12814` and the Qwen3-4B-Instruct-2507 Q4_K_M GGUF under `~/.local/share/form-compiler-f1`. The layout is `bin/llama-b12814`, `bin/cudart-llama-b12814-bin-ubuntu-cuda-12.8-x64` and `model.gguf`. Set `FC_LLAMA_HOME` to change that location. The benchmark stops its loopback server after the local pass. The Opus backend uses the installed, authenticated Claude CLI with the exact `claude-opus-5-5` model ID. [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b12814), [GGUF weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)

## Engine entry point

`src/browser.mjs` exports `launch()` and `run(browser, entry, data, options)`. Pass an `ask` callback, a tokenizer with `encode(text)`, a `reserveLoad` callback, and a `findPlan(fingerprint)` callback for cache mode. The return value contains the initial view, diffs, timings, per-field read-back, network audit and any proven replay plan.

`observe.mjs` consumes public CDP commands on a session with a `send(method, args)` interface. Playwright opens those sessions. An extension port can send the same commands through `chrome.debugger` and supply its own target attachment. The observer counts candidate listener queries. Delegated and closed-source handlers may run without a listener on the eventual control.

The runtime makes local DOM changes. A capture-phase guard blocks form and commit clicks, and the network fence closes before actions begin. Read-back records a selected file by name. For public applications, the fence blocks transfer to upload endpoints.
