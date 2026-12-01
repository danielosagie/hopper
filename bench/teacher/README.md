# Collect Sol trajectories

Use the pinned MiniWoB++ checkout and Python environment described in the [MiniWoB++ benchmark](../miniwob/README.md). The teacher uses the same loopback-only browser worker and episode tools. It runs Codex with `gpt-6.2-sol` on ultrafast and uses the existing `~/.codex-bench` credentials symlink.

The shared folder must have L1's `heldout/FROZEN` marker and the files from that commit. Create a state directory on the WSL disk for the temporary Hopper stores.

```sh
mkdir -p /path/to/teacher-state
node bench/teacher/run.mjs \
  --shared /path/to/l-shared \
  --checkout /path/to/miniwob-plusplus \
  --python /path/to/miniwob-venv/bin/python \
  --out /path/to/l-shared/data \
  --state-root /path/to/teacher-state \
  --parallel 4 \
  --deadline 2026-12-01T15:00:00-05:00 \
  --report /path/to/REPORT-L2.md \
  --log /path/to/teacher.log >> /path/to/teacher.log 2>&1
```

Run one collector per output directory. Repeat the same command after an interruption to resume. The collector checks the frozen copy, keeps prior receipts and skips scored episodes. It saves unscored attempts separately and retries their seeds. Use `--smoke --parallel 1` with its own output directory to score a single training-allowed `click-button` episode.

The output README describes the chat rows and receipts. The shards contain whole episodes with full checker credit and use one line per Hopper tool decision. The first full shard publishes `SHARD1_READY` after 2,000 decisions.
