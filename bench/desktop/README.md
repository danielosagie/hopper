# Compile a Linux desktop

Use a disposable Ubuntu task container. Xvfb and Openbox run under a private D-Bus session. The container has a fresh home, no network and no host mounts.

```sh
docker build -f bench/desktop/Dockerfile -t hopper-b3:local .
node bench/desktop/smoke.mjs hopper-b3:local --apps
```

Use `--build-arg HOPPER_DESKTOP_BASE=desktop-base` for the smoke image without the workstation apps. Omit `--apps` when checking that image.

The observer reads the focused AT-SPI window and subscribes to focus, window, children, state, property and text events. It batches changes for 8 ms and updates the affected rows or subtree. Window changes, stale cursors and wide diffs return a fresh view. Action IDs are bound to a window token. AT-SPI action, editable-text and value interfaces come first. Keyboard and coordinate dispatch stay inside the task window. Verify edits from the tree or provide an expected tree change. A timeout returns an unverified receipt.

The bridge exposes Hopper's CDP compiler for Chromium and VS Code when the focused window matches a local CDP target. It adds UNO document facts for LibreOffice and PTY text for the task terminal. File reads list a directory within the task home. App skills store steps with window and state fingerprints. The same observer socket accepts `observe`, `act`, `metrics` and bounded `crop` requests.

An MCP client can attach to a task container with `node bench/desktop/mcp.mjs CONTAINER`. Start the container with `--network none --label org.hopper.desktop=benchmark`. Use `hopper_desktop_see` for the current window token and revision. The server also exposes actions, file listings, UNO operations and skill storage.

## OSWorld-derived run

Use the pinned upstream revision in [sample.json](sample.json). `freeze.py` selects 50 tasks proportionally across the upstream domains and is shared with the VM lane. The container runner records the eligible subset and skip reasons. It ports local setup and checker file transport, then calls the pinned upstream Python metric with the task's evaluator arguments. Original tasks that require live sites, an unported setup or an unported evaluator stay in the inventory with an exclusion reason.

Install the metric dependencies in an evaluator environment. Use the CPU PyTorch distribution for EasyOCR imports.

```sh
python -m pip install openpyxl pandas rapidfuzz formulas cssselect lxml xmltodict tldextract \
  python-pptx python-docx odfpy pillow numpy scikit-image opencv-python-headless pyyaml pdfplumber PyPDF2
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install easyocr
node bench/desktop/run.mjs --upstream /mnt/f/hopper-b3/OSWorld \
  --directory /mnt/f/hopper-b3/run --evaluator /absolute/path/to/evaluator/bin/python
```

Use `--model` or `--task` more than once to run a subset of the frozen inventory. The runner records per-step times and container metrics. The task container can use local ShowUI grounding if the host runs the model on loopback and the runner receives `--vision http://127.0.0.1:49130`. It sends a crop of at most 480 by 360 pixels to that local endpoint and verifies the resulting click against the tree.
