# Compile a Linux desktop

Use a disposable Ubuntu task container. Xvfb and Openbox run under a private D-Bus session. The container has a fresh home, no network and no host mounts.

```sh
docker build -f bench/desktop/Dockerfile -t hopper-b3b:local .
node bench/desktop/smoke.mjs hopper-b3b:local --apps
```

Use `--build-arg HOPPER_DESKTOP_BASE=desktop-base` for the smoke image without the workstation apps. Omit `--apps` when checking that image.

The observer reads the focused AT-SPI window and subscribes to focus, window, children, state, property and text events. It batches changes for 8 ms and updates the affected rows or subtree. Window changes, stale cursors and wide diffs return a fresh view. Action IDs are bound to a window token. AT-SPI action, editable-text and value interfaces come first. Keyboard and coordinate dispatch stay inside the task window. Verify edits from the tree or provide an expected tree change. A timeout returns an unverified receipt.

The bridge exposes Hopper's CDP compiler for Chromium and VS Code when the focused window matches a local CDP target. It adds UNO document facts for LibreOffice and PTY text for the task terminal. File reads list a directory within the task home. App skills store steps with window and state fingerprints. The same observer socket accepts `observe`, `act`, `metrics` and bounded `crop` requests.

An MCP client can attach to a task container with `node bench/desktop/mcp.mjs CONTAINER`. Start the container with `--network none --label org.hopper.desktop=benchmark` and no mounts. Use `hopper_desktop_see` for the current window token and revision. GIMP and windows with sparse accessibility trees can include an MCP image. Use `hopper_desktop_screenshot` to inspect a specific region. Both return the screen origin for pixel coordinates. Use the latest window token and refresh the view after an unverified action.

Use `hopper_desktop_document` to read and write a Calc range or set a Writer paragraph style across numbered paragraphs. Both edits verify the result through UNO. Use `hopper_desktop_run` for up to six typed steps in the same window. A script stops at the first unverified step or window change.

## OSWorld-derived run

Use the pinned upstream revision in [sample.json](sample.json). `freeze.py` selects 50 tasks proportionally across the upstream domains and is shared with the VM lane. The container runner records the eligible subset and skip reasons. It ports local setup and checker file transport, then calls the pinned upstream Python metric with the task's evaluator arguments. Original tasks that require live sites, an unported setup or an unported evaluator stay in the inventory with an exclusion reason.

Install the metric dependencies in an evaluator environment. Use the CPU PyTorch distribution for EasyOCR imports.

```sh
python -m pip install openpyxl pandas rapidfuzz formulas cssselect lxml xmltodict tldextract \
  python-pptx python-docx odfpy pillow numpy scikit-image opencv-python-headless pyyaml pdfplumber PyPDF2
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install easyocr
node bench/desktop/run.mjs --upstream /mnt/f/hopper-b3/OSWorld \
  --directory /mnt/f/hopper-b3/run-b3b --evaluator /absolute/path/to/evaluator/bin/python
```

Each model session calls `bench_next` for the task and its first compiled view and `bench_submit` for the official score. The runner uses a fresh container for each episode. The episode clock starts after setup and the first read. A full-credit cold episode can save a workflow when a UNO operation verifies its own result in the focused document. A warm trial can receive one workflow from another task if the current view establishes the same LibreOffice editor and a compatible document window. The runner records each gate decision along with episode receipts, batch startup times, per-tool times and container memory. Rerun the same command with the same commit and image to resume.

Use `--sample heldout-b4.json` for the 30-task portable sample. Its task IDs are off-limits for tuning. Use `--model` or `--task` more than once to run a subset of a frozen inventory. Set `--phase cold` or `--phase warm` to run one pass. The runner uses both passes by default. Codex uses `~/.codex-bench` and Sol uses ultrafast. Set `--assets` to reuse an existing OSWorld asset cache. Use `--stage-runtime` with a previously built Hopper desktop image to copy the current desktop code into each disposable container before startup.

Use `--paired --skill-donors /absolute/path/to/donor/run` for a warm skills trial and a warm control on each task. The donor run needs cold receipts from a separate task sample on the same image. Both arms use one new model session per episode and the same action budget. The frozen sample seed sets their order within each pair. The runner records that order, the donor receipt hashes and both outcomes.

If the host runs ShowUI on loopback, pass `--vision http://127.0.0.1:49130` to enable the optional grounding tool. It sends a crop of at most 480 by 360 pixels to that local endpoint and verifies the resulting click against the tree.
