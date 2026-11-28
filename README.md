# Hopper

Hopper compiles a web interface into a small view an LLM can act on. It binds intent to typed browser actions, runs them deterministically, and checks the result in the browser. It saves verified mappings so the next run can skip the model. When a site changes, Hopper rebinds the parts that broke and checks them again.

Hopper can read a page, act on controls, fill forms, navigate across pages, extract data to a schema, or run a goal with `do`. Long tasks save checkpoints and resume after a restart. Vision resolves targets from screenshots when the DOM has no usable labels, including on canvas. The dashboard shows proof, unanswered fields, and approval controls for registered fixtures.

## Quick start

Use Node.js 22.13 or later on Linux.

```sh
npm ci
npx playwright install chromium --only-shell
npm_config_prefix="$HOME/.local" npm link
export PATH="$HOME/.local/bin:$PATH"
hopper serve
```

Open the loopback URL and enter the token from the printed file path. Put `model.gguf` and the pinned llama.cpp build in `~/.local/share/hopper`, or set `HOPPER_LLAMA_HOME`. Use `hopper serve --no-model` for rules and cached mappings. Set `HOPPER_HOME` to override the state directory. On first use, Hopper moves `form-compiler` to `hopper` under `XDG_STATE_HOME` or `~/.local/state` if the new directory is absent. [Qwen weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF) · [llama.cpp build b12814](https://github.com/ggml-org/llama.cpp/releases/tag/b12814)

Run `hopper demo` with the local model installed to try offline extraction, navigation, a two-step fill, and replay with zero model calls. Stop the service first or run the demo on another port with `--port 4748`.

## Browser adapters

Headless Chromium runs in a disposable context. Use the Chromium extension's dedicated profile for unattended runs. Use attach mode for supervised runs on one tab you already have open. The rest of the profile keeps normal network access. Hosted Chromium runs behind an egress proxy in Docker. The Anorha tray runs emitted tasks with its own browser actor. [Extension setup](extension/README.md) · [Adapter setup and SDK](docs/USAGE.md) · [Architecture](docs/ARCHITECTURE.md)

## Safety

Hopper checks robots.txt for agent-chosen documents and bulk reads. Browser fences block writes on public runs, and Hopper stops before submission. Only registered loopback fixtures can submit, with a separate approver credential and one approved click and POST. [Threat model](THREAT-MODEL.md)

## Measurements

The F18 runs proved 136 of 150 assignments across three browser adapters and verified all 35 dry browser audits with zero released writes. Five cached extractions took a median 63 ms with zero model calls. In F33, local ShowUI hit 13 of 20 screenshot targets at a median 0.53 seconds. [System measurements](docs/reports/REPORT-F18.md#final-system-table) · [Vision measurements](docs/reports/REPORT-F33.md#grounding) · [Lane reports](docs/reports/)
