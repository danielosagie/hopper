# Hopper WebArena benchmark

## Setup

The frozen sample has 100 single-site tasks. It has 25 each from WebArena store admin, WebArena GitLab, WebArena Reddit, and VisualWebArena Reddit. The sampler sorts each group by SHA-256 of the fixed seed and task ID and selects the first 25. The manifest records both task-file hashes. [Frozen sample](../evidence/f31/sample.json)

| Site | Canonical archive | Archive size |
| --- | --- | ---: |
| Magento store admin | `shopping_admin_final_0719.tar` | 9.64 GB |
| GitLab | `gitlab-populated-final-port8023.tar` | 77.76 GB |
| Reddit with media | `postmill-populated-exposed-withimg.tar` | 53.44 GB |

The canonical repositories are WebArena at `dce0468` and VisualWebArena at `89f5af2`. Both use execution-based task evaluators. VisualWebArena uses the same Reddit site and adds screenshots, reference images and image-based evaluators. I left out the map because it needs a separate tile, routing and geocoding server. Its self-hosted backend setup calls for about 180 GB of downloads. [WebArena setup](https://github.com/web-arena-x/webarena/blob/dce04686a56253aefba7b18a4fa0937cf1dc987b/environment_docker/README.md) · [VisualWebArena setup](https://github.com/web-arena-x/visualwebarena/blob/89f5af29305c3d1e9f97ce4421462060a70c9a03/environment_docker/README.md)

The restart left a complete store-admin archive and sparse GitLab and Reddit archives. The canonical GitLab Archive.org mirror returned HTTP 403, Google Drive returned a download quota page on most resumed ranges, and the CMU mirror refused the connection. I also tried the smaller WebArena-Verified images, which preserve the same applications and change some setup and app behavior. Reddit's image changes votes, rate limits and URL handling. [Optimized image sizes](https://servicenow.github.io/webarena-verified/v1.2.3/environments/) · [Reddit changes](https://servicenow.github.io/webarena-verified/v1.2.3/environments/reddit/)

Docker reported these image sizes. RAM is the highest sample while each app was starting. Steady-state RAM and time to readiness were unavailable.

| App | Docker size, GB | Peak sampled RAM | Setup observed |
| --- | ---: | ---: | --- |
| Canonical store admin | 9.64 | Unavailable | Docker registered the image about 41 minutes after the import started. The import command finished in 87m 23.75s. The earlier container launch stalled. |
| Optimized store admin | 1.25 | 282.3 MiB | Docker created the fallback in 272.90 s. Its HTTP port refused the last probe. |
| Optimized GitLab | 22.01 | 586.3 MiB | GitLab returned HTTP 502 at least 20 minutes after its container started. |
| Optimized Reddit | 4.57 | 251.6 MiB | Docker took 3m 05s from create to start. The favicon responded after startup and a dynamic request returned HTTP 504. |

WSL had about 368 GiB available at the start and 269 GiB near cleanup. This is a shared filesystem measurement. Peak sampled swap use was 7.7%. Linux's ten-second I/O pressure reached 100.0%. [Setup receipt](../evidence/f31/setup.json)

## Hopper adapter

Claude Opus 5.5 uses the seven Hopper MCP tools with a 12-turn limit and low effort, as in the earlier agent runs. It has the task prompt, any reference image and one open browser session. The runner gives the upstream evaluator that session's final page and the agent's answer. The browser can send requests only to the benchmark origin. The container uses an internal Docker network. Its benchmark port is exposed on `127.0.0.1` while the runner is active. The browser runs in a separate network namespace and gets its own scratch profile. [Runner](../bench/webarena/run.mjs) · [Worker](../bench/webarena/worker.mjs) · [Write allowlist](../server/benchmark-navigation.mjs)

The second pass seeds Hopper's compiled state, gives the planner previously visited paths and replays a saved UI skill when its steps can be reused. The evaluator checks the new result independently. String-answer tasks ask the agent to read from the current app again.

## Published scores

These papers report results for their own task sets, models and scoring conditions. The Hopper sample excludes multi-site tasks and includes only three sites. A score on that sample cannot establish a leaderboard ranking. The second pass repeats the same intents with saved skills, so it has a different purpose from a fresh-agent comparison.

| Source | Benchmark | Store admin | GitLab | Reddit | Overall |
| --- | --- | ---: | ---: | ---: | ---: |
| WebArena, GPT-4, July 25, 2023 | WebArena | | | | 14.41% |
| VisualWebArena, GPT-4V with Set-of-Mark, January 24, 2024 | VisualWebArena | | | | 16.4% |
| Branch-and-Browse, GPT-4o with Playwright MCP, July 2026 | WebArena | 26.4% | 36.7% | 50.9% | 35.8% |
| Branch-and-Browse, GPT-4o, July 2026 | VisualWebArena | | | 25.5% | 32.7% |

[Zhou et al.](https://arxiv.org/abs/2307.13854) · [Koh et al.](https://arxiv.org/abs/2401.13649) · [He et al., tables 2 and 3](https://aclanthology.org/2026.acl-long.838.pdf)

## Trial results

| Task group | Frozen tasks | Cold graded | Warm graded | Success rate, time, steps and model calls |
| --- | ---: | ---: | ---: | --- |
| WebArena store admin | 25 | 0 | 0 | Unavailable |
| WebArena GitLab | 25 | 0 | 0 | Unavailable |
| WebArena Reddit | 25 | 0 | 0 | Unavailable |
| VisualWebArena Reddit | 25 | 0 | 0 | Unavailable |
| Overall | 100 | 0 | 0 | Unavailable |

The Reddit trial driver stopped during its readiness check. The installed forum served the favicon over the private bridge, while the home page returned HTTP 504. One PHP worker held the Symfony production cache lock while reading dependency files, and four other workers queued behind it. GitLab started and returned HTTP 502 in its health checks. Docker still held the canonical store-admin container name after the launch command stalled. The optimized fallback started and refused the last HTTP probe. No trial reached an official verdict, so there is no warm-pass delta or task failure ranking. [Trial summary](../evidence/f31/summary.json)

## Verification and fixes

A scratch fixture verified that Hopper sent one local POST and that a second loopback server received zero requests. The check exposed a race between clicking Submit and receiving the navigation receipt. The benchmark adapter now waits for a navigation request and the new document before it reports the state, or waits for the response on a write that stays on the page. The upstream evaluator timed out during Python Playwright import on that fixture. The fixture is outside the sampled task set. [Regression test](../test/benchmark-navigation.test.mjs)

Docker ignored the published mapping on the internal bridge. The runner now exposes the app through a temporary relay bound to `127.0.0.1` when that happens. The browser still uses a separate loopback-only network namespace. The relay closes when the runner exits. The three focused tests and four existing guard and vision tests passed. The existing approval integration tests timed out during the storage pressure and their rerun was stopped. [Relay](../bench/webarena/run.mjs)

## Video

The requested `fc/evidence/f31/webarena.mp4` and 30-second highlight have no task footage with official verdicts. There are no benchmark cuts to check with ffprobe. Scratch recordings remain on disk with the run files.

## Cleanup

GitLab, Reddit and the store-admin fallback all exited. The four Docker images and the partial canonical GitLab and Reddit archives remain on disk. The browser workers and local vision server shut down. [Setup receipt](../evidence/f31/setup.json)

## Commits

- `a84a685` Run WebArena tasks through isolated Hopper sessions
- `9a90528` Keep WebArena scoring on one browser session
- `7e51361` Allow official evaluators time to load on disk
- `75706b8` Wait for benchmark writes before checking the page
- `578b30c` Expose private benchmark apps through loopback relays
- `Record WebArena setup and verification results` records this report, the trial summary and the focused regression check.
- `Record the completed Magento image import` adds the final import duration and cleanup disk reading.
