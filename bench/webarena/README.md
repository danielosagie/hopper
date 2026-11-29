# WebArena trials

Use Linux user, PID and network namespaces, Docker, Node 22, Chromium and authenticated Claude Code. The browser starts with a scratch profile. The worker tests that its namespace has no route off loopback. A proxy allows only the active benchmark origin. The Docker container runs on an internal network. If Docker suppresses publishing on that network, the runner forwards the app's port through a relay bound to `127.0.0.1`. The benchmark uses a separate in-process allowlist. The Hopper CLI and production server defaults stay dry.

Use a directory on disk for the upstream repositories, Python environments and trial receipts. The canonical setup references are [WebArena](https://github.com/web-arena-x/webarena/blob/dce04686a56253aefba7b18a4fa0937cf1dc987b/environment_docker/README.md) and [VisualWebArena](https://github.com/web-arena-x/visualwebarena/blob/89f5af29305c3d1e9f97ce4421462060a70c9a03/environment_docker/README.md). The forum image with media is shared by both benchmarks. Put the two upstream repos in `webarena` and `visualwebarena` and install the evaluator's Python dependencies in `wa-python` and `vwa-python`. Put NLTK tokenizer data in `nltk`. VisualWebArena's VQA checks use the upstream BLIP-2 model in `huggingface`. The isolated worker reports an evaluator error if a required online judge or model is unavailable.

Load the upstream images using `docker load --input`. Pass `verified` as the third `site.sh` argument to use an already pulled WebArena-Verified image. Record its image ID because the optimized apps have changes such as different Reddit voting behavior. Reset the container before a new pass to restore the original database. Run both forum datasets in the same order on both passes. Use one job if the tasks overlap in the UI or mutate the same records. [WebArena-Verified images](https://servicenow.github.io/webarena-verified/v1.2.3/environments/)

```sh
npm ci
bench/webarena/site.sh shopping_admin reset
node bench/webarena/run.mjs --directory "$trial_dir" --upstream "$upstream_dir" \
  --chromium "$chromium" --site shopping_admin --container f31-shopping_admin \
  --phase cold --record
bench/webarena/site.sh shopping_admin reset
node bench/webarena/run.mjs --directory "$trial_dir" --upstream "$upstream_dir" \
  --chromium "$chromium" --site shopping_admin --container f31-shopping_admin \
  --phase warm --record
bench/webarena/site.sh shopping_admin stop
node bench/webarena/summary.mjs "$trial_dir" "$trial_dir/summary.json"
```

Freeze the manifest with `--phase sample`. A repeated run checks the manifest against the same source files and resumes from per-task receipts. `--task` accepts a full manifest ID and can be repeated. Use `--phase fixed` to store a post-fix rerun. Use `--retry-infrastructure` to retry an unscored trial while retaining its previous receipt. If the previous attempt may have written to the app, reset the site first.

The model receives the task intent, reference images when present and the open session. The upstream evaluator receives the model answer and the live Chromium page. The cold pass saves replayable MCP steps after an official pass and keeps Hopper's compiled state. Warm starts with that state and can reuse a saved skill. A saved skill contains actions and visited pages. Each warm run goes through the upstream evaluator. `--vision-port 49130` connects the worker to an independently started F30 Qwen vision server. Receipts report actual requests to that server.
