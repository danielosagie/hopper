# Motion benchmark

The inventory pins 12 development tasks, 12 independently authored browser tasks, three seeds per task, six executor modes and a combination. The browser worker launches Chromium in a loopback-only Linux network namespace and serves its only document and delayed GET in process. The desktop worker uses a local B3 image with no network and no mounts.

Build the B3 desktop base from the B3 worktree. The base has GTK, Xvfb, Openbox and the B3 observer.

```sh
docker build --build-arg HOPPER_DESKTOP_BASE=desktop-base \
  -f bench/desktop/Dockerfile -t hopper-motion-b3:local .
```

Run the motion benchmark from Hopper's directory after installing its dependencies.

```sh
node bench/motion/run.mjs --out /mnt/f/hopper-d2/run --parallel 3
node bench/motion/summary.mjs /mnt/f/hopper-d2/run
node --test --test-concurrency=1 test/motion.test.mjs bench/motion/browser.test.mjs
```

The first run measures settle timing on development fixtures. Reuse that calibration for every arm and model in a comparison with `--calibration`. The runner validates the task commit, shuffles jobs with the selection seed and writes one receipt per task, arm, model and seed. Rerun with the same directory to resume. Use `--retry-infrastructure` after resolving provider or engine startup errors.

Use `--model`, `--arm`, `--split`, `--task` and `--seed` to run subsets. For desktop trials use `--engine desktop` and `--image` to select a different local B3 image. `--scripted` runs the development planner with simulated model delay. `--record-video` writes the browser captures to a scratch directory. Scripted trials stay outside the model results.

Codex uses `~/.codex-bench`. Set up its `auth.json` as a symlink to your existing Codex credentials. `--model gpt-6.2-sol` requests ultrafast. `--model gpt-6.2-sol-default` selects the same model on its default tier. The JSON summary's `modelStepMs` is the median planner call duration, including CLI startup for each call.
