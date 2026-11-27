# Form compiler

The compiler takes a page URL and supplied values, exposes numbered controls, binds data keys and runs typed field operations, and returns a JSON receipt. It uses a new headless Chromium context for each run.

```sh
npm ci
npx playwright install chromium --only-shell
npm test
npm run bench -- --mode=local,cache,opus
node src/summarize-f2.mjs
```

The measured manifest is in `fixtures/corpus-f2.json`. `npm run discover` samples public postings and excludes the F1 posting IDs. The benchmark resumes from the receipts in `evidence/f2/runs` and counts visits in `evidence/f2/load-budget.jsonl`. Choose a subset with `--only=offline,custom`. `FC_EVIDENCE` changes the output directory. The load ledger remains shared. Chromium uses Playwright's headless shell. `FC_CHROMIUM` selects another local Chromium executable.

The local backend expects llama.cpp build `b12814` and the Qwen3-4B-Instruct-2507 Q4_K_M GGUF under `~/.local/share/form-compiler-f1`. The layout is `bin/llama-b12814`, `bin/cudart-llama-b12814-bin-ubuntu-cuda-12.8-x64` and `model.gguf`. Set `FC_LLAMA_HOME` to change that location. The benchmark stops its loopback server after the local pass. The Opus backend uses the installed, authenticated Claude CLI with the exact `claude-opus-5-5` model ID. [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b12814), [GGUF weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)

## Engine entry point

`src/browser.mjs` exports `launch()` and `run(browser, entry, data, options)`. Pass an `ask(input, schema)` binder, a tokenizer with `encode(text)`, and a `reserveLoad` callback. Share the object returned by `emptyCache()` and a recipe map across runs. Call `remember(cache, receipt.plan)` to save bindings after a run. The receipt includes the view, binding sources, typed writes, timings, per-field proof, exact unanswered questions, and network audit.

The rule binder runs before the model. A model receives only unresolved fields and returns a map of field IDs to data keys, skips, or unanswered questions. The runtime picks the operation from the control kind. For a custom dropdown it opens the widget, scopes the newly visible options to the popup, searches if needed, selects the best unique match, and reads the control back. Cache replay uses the current data against the saved binding and runs the same proof. Applicant, document, link, and screening sections have separate fingerprints.

`observe.mjs` consumes public CDP commands on a session with a `send(method, args)` interface. Playwright opens those sessions. An extension port can send the same commands through `chrome.debugger` and supply its own target attachment. The observer counts candidate listener queries. Delegated and closed-source handlers may run without a listener on the eventual control.

The runtime makes local DOM changes. A capture-phase guard blocks form and commit clicks, and the network fence closes before actions begin. Read-back records a selected file by name. For public applications, the fence blocks transfer to upload endpoints.
