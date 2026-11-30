# Hopper desktop benchmark

`sample.json` is the frozen Windows task inventory. It uses seed `hopper-windows-d1-2026-11-29` and was committed at `9f92396704a6c06c4a0e678ff195ae7d5f59589b`. The first 15 tasks are for development. Hold the last 15 until the implementation is locked. Each trial opens a fresh fixture and permits 12 action calls. The checker reads the saved TXT, RTF or PNG, or reads the Calculator display.

Run from WSL on the Windows benchmark PC. The Windows helper compiles with the installed .NET Framework tools. It writes the binary, app fixtures and trial receipts under `F:\hopper-d1`. Run one benchmark process at a time in the interactive session.

```sh
node bench/desktop-d1/run.mjs --directory /mnt/f/hopper-d1/run-one
node bench/desktop-d1/summary.mjs /mnt/f/hopper-d1/run-one
```

Use `--model`, `--mode`, `--split` or `--task` to run a subset. A receipt directory records the sample, helper digest and build commit. Rerun from that build to resume. Pass retry directories after the original directory to summarize their replacement results. If the direct Calculator launch fails, supply the exact launch error to `--block-calculator` to record the setup exclusions. Tree mode uses numbered controls. Hybrid mode allows a cropped image and merges grounded points into the view. By default, the driving model finds the point. Provide a loopback llama.cpp ShowUI endpoint with `--vision` for local grounding. Screen mode uses window captures and coordinate clicks.

Codex uses `~/.codex-bench`. Set up its `auth.json` as a symlink to your existing Codex credentials. The Hopper MCP configuration comes from command-line overrides. `--model gpt-6.2-sol` requests ultrafast. `--model gpt-6.2-sol-default` selects the same model on its default tier. Use `--cleanup-fixtures` to delete each app's working directory after its checker runs.

## Desktop MCP

```sh
node cli/hopper.mjs mcp --offline --desktop windows --desktop-app notepad
node cli/hopper.mjs mcp --offline --desktop linux --desktop-container HOPPER_B3_CONTAINER
node cli/hopper.mjs mcp --offline --desktop macos --desktop-app textedit
```

Set `target` to `desktop` for `hopper_see`, `hopper_act`, `hopper_screenshot` and `hopper_point`. With `hopper_act`, pass the window token and a numbered control with one of the actions listed for that control. Screenshots and crop grounding are available in the corresponding `--desktop-mode`. A screenshot gives its screen origin. Add that origin to pixel coordinates before using `hopper_act` with `at`. For `hopper_point` with driving-model vision, pass coordinates relative to the returned crop and click the numbered result.

Windows supports the named built-in apps and starts them in an owned job. The Linux source imports B3's observer from an offline, mount-free B3 container labeled `org.hopper.desktop=benchmark`. macOS starts a new instance of TextEdit or Calculator and requires Accessibility permission. Its window capture uses ScreenCaptureKit on macOS 14 or later and requires Screen Recording permission. The macOS helper has recorded-tree coverage. Live macOS validation is pending.
