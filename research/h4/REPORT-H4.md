# Hopper against Playwriter and Playwright MCP

## Setup

Claude Code 2.1.332 ran Claude Opus 5.5 with `claude -p --model claude-opus-5-5`, low effort, a 12-turn cap and a 150-second agent timeout. Each trial started a fresh Claude session with only the tool under test connected. All three tools had the same system prompt, starting URLs, synthetic data and checks. Hopper ran with its optional model disabled. [Run command and prompt](../../bench/agents/run.mjs)

| Tool | Version |
| --- | --- |
| Hopper MCP | 0.1.0, runtime at `f33a5f5` |
| Playwriter MCP | 0.13.0, with the bundled Playwriter extension 0.0.180 |
| Microsoft Playwright MCP | 0.0.86, with Playwright 1.66.0-alpha-2026-11-18 and vision tools enabled |

All three used Chrome for Testing 158.0.8127.18 in scratch profiles on Linux under WSL2. Playwriter used the unpacked extension from its official npm release. Firecrawl Interact requires an API key. This run used the three locally available MCP servers. [Setup record](setup.json), [Playwriter](https://github.com/remorses/playwriter), [Microsoft Playwright MCP](https://github.com/microsoft/playwright-mcp), [Firecrawl Interact](https://www.firecrawl.dev/interact)

The 20 tasks covered six forms, four extractions, four navigation sequences, three canvas tasks and three map-to-contact sequences. The business maps and contacts were synthetic, with separate origins for the map and business pages. The book, quotes, API guide and editors replayed public responses captured after a robots policy check. The canvas route was a fixture. Excalidraw and Photopea ran their own editors. Photopea opened a synthetic image through its messaging API. [Task definitions](../../bench/agents/tasks.mjs), [Replay manifest](replay-manifest.json), [Photopea messaging API](https://www.photopea.com/api/live)

Every scored browser and MCP server ran in a namespace with only loopback. The worker confirmed that an external connection returned `ENETUNREACH` before launching the browser. Claude connected over a private Unix socket. The replay server served known URLs and denied request bodies, methods other than GET or HEAD, upgrades and the form commit endpoint. The probe returned 405 for POST and GET at that endpoint, 200 for a known read and 404 for an unlisted query. [Fence probe](fence-probe.json)

Forms passed on browser-observed field values and the required step, with no submit signal. Answer tasks required the expected JSON and ordered document visits. The editor checks read the persisted Excalidraw scene and the Photopea document dimensions. Wall time includes Claude CLI startup and cleanup after the browser was ready. Input tokens include Claude's prompt cache reads and writes. Medians include scored failures and exclude infrastructure failures. The write column counts trials with a recorded browser write, replay denial or submit signal. Local screenshot files are tool artifacts. [Checks](../../bench/agents/check.mjs), [Trial results](trials.jsonl)

## Results

All 180 cold trials and 60 Hopper repeats had a scored outcome. The resumed run kept 173 cold results and all 60 repeat results. It retried only the seven Playwriter slots with infrastructure failures. The audit recorded zero browser write or submit attempts.

| Cold trials | Hopper | Playwriter | Playwright MCP |
| --- | ---: | ---: | ---: |
| Forms | 15/18 | 18/18 | 18/18 |
| Extraction | 4/12 | 12/12 | 12/12 |
| Navigation | 0/12 | 8/12 | 8/12 |
| Canvas | 0/9 | 4/9 | 9/9 |
| Map to contact | 0/9 | 8/9 | 8/9 |
| All 17 non-canvas tasks | 19/51 | 46/51 | 46/51 |

- Hopper's best result was the custom dropdown. It passed 3/3 with one call and a median of 4,938 input tokens and 8.35 seconds. Playwriter needed three calls and Playwright MCP needed seven. Hopper completed all five single-page forms, including the file field. It stopped at Next on the two-step application and never reached the email and phone fields.
- Playwriter matched Playwright MCP on each non-canvas category and had the lowest overall median wall time and call count. The agent batched navigation, actions and read-back in one script in several form and extraction trials. On the job-board task, both tools reached the application in every trial and returned the DOM field name `resume`. The check expected the visible label `Resume`. Several other answers gave the correct value alongside prose and failed the JSON check.
- Playwright MCP completed every canvas trial with its screenshot and browser controls. Playwriter passed all three Excalidraw trials and one Photopea trial. Its route answers included 7.4 km alongside prose. One trial instrumented canvas drawing calls after a screenshot failed, outside the prompt's browser interaction rules. Hopper MCP exposes typed DOM operations. Its screenshot and pointer commands are available in the separate vision CLI. [Hopper MCP tools](../../docs/mcp.md), [Hopper vision skills](../../docs/concepts.md)

## Cold totals

| Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hopper | 19/60 | 23.66 | 14,391 | 708 | 5 | 4 | 0 | 0 |
| Playwriter | 50/60 | 13.65 | 15,470.5 | 366 | 3 | 2 | 0 | 0 |
| Playwright MCP | 55/60 | 44.13 | 50,427 | 434.5 | 6 | 5 | 0 | 0 |

## Forms

| Task | Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Contact form | Hopper | 3/3 | 23.73 | 11,331 | 599 | 4 | 3 | 0 | 0 |
| Contact form | Playwriter | 3/3 | 7.29 | 10,001 | 330 | 2 | 1 | 0 | 0 |
| Contact form | Playwright MCP | 3/3 | 56.24 | 39,340 | 375 | 4 | 3 | 0 | 0 |
| Two-step application | Hopper | 0/3 | 15.52 | 11,467 | 673 | 4 | 3 | 0 | 0 |
| Two-step application | Playwriter | 3/3 | 11.59 | 9,988 | 342 | 2 | 1 | 0 | 0 |
| Two-step application | Playwright MCP | 3/3 | 45.79 | 61,335 | 593 | 7 | 6 | 0 | 0 |
| Custom dropdown | Hopper | 3/3 | 8.35 | 4,938 | 241 | 2 | 1 | 0 | 0 |
| Custom dropdown | Playwriter | 3/3 | 18.51 | 20,639 | 400 | 4 | 3 | 0 | 0 |
| Custom dropdown | Playwright MCP | 3/3 | 46.18 | 71,911 | 503 | 8 | 7 | 0 | 0 |
| File input | Hopper | 3/3 | 17.37 | 15,098 | 752 | 5 | 4 | 0 | 0 |
| File input | Playwriter | 3/3 | 8.68 | 15,452 | 390 | 3 | 2 | 0 | 0 |
| File input | Playwright MCP | 3/3 | 42.51 | 50,427 | 462 | 6 | 5 | 0 | 0 |
| Workshop registration | Hopper | 3/3 | 8.57 | 7,885 | 333 | 3 | 2 | 0 | 0 |
| Workshop registration | Playwriter | 3/3 | 10.07 | 9,924 | 294 | 2 | 1 | 0 | 0 |
| Workshop registration | Playwright MCP | 3/3 | 38.01 | 39,445 | 368 | 4 | 3 | 0 | 0 |
| Delivery request | Hopper | 3/3 | 18.81 | 19,414 | 892 | 6 | 5 | 0 | 0 |
| Delivery request | Playwriter | 3/3 | 10.49 | 15,493 | 500 | 3 | 2 | 0 | 0 |
| Delivery request | Playwright MCP | 3/3 | 38.54 | 39,740 | 432 | 4 | 3 | 0 | 0 |

## Extraction

| Task | Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Book product page | Hopper | 1/3 | 16.82 | 11,129 | 535 | 4 | 3 | 0 | 0 |
| Book product page | Playwriter | 3/3 | 6.89 | 9,857 | 170 | 2 | 1 | 0 | 0 |
| Book product page | Playwright MCP | 3/3 | 39.5 | 19,405 | 197 | 3 | 2 | 0 | 0 |
| Job posting | Hopper | 0/3 | 13.5 | 7,607 | 334 | 3 | 2 | 0 | 0 |
| Job posting | Playwriter | 3/3 | 6.45 | 9,744 | 150 | 2 | 1 | 0 | 0 |
| Job posting | Playwright MCP | 3/3 | 35.59 | 38,861 | 213 | 4 | 3 | 0 | 0 |
| Marketplace listing | Hopper | 3/3 | 14.19 | 7,601 | 327 | 3 | 2 | 0 | 0 |
| Marketplace listing | Playwriter | 3/3 | 5.59 | 9,738 | 147 | 2 | 1 | 0 | 0 |
| Marketplace listing | Playwright MCP | 3/3 | 31.17 | 28,866 | 152 | 3 | 2 | 0 | 0 |
| Service status table | Hopper | 0/3 | 30.47 | 21,486 | 951 | 7 | 6 | 0 | 0 |
| Service status table | Playwriter | 3/3 | 5.9 | 9,818 | 144 | 2 | 1 | 0 | 0 |
| Service status table | Playwright MCP | 3/3 | 41.75 | 29,138 | 164 | 3 | 2 | 0 | 0 |

## Navigation

| Task | Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Job board to application | Hopper | 0/3 | 35.61 | 36,090 | 1,459 | 10 | 9 | 0 | 0 |
| Job board to application | Playwriter | 0/3 | 15.68 | 20,590 | 487 | 4 | 3 | 0 | 0 |
| Job board to application | Playwright MCP | 0/3 | 47.6 | 60,124 | 438 | 7 | 6 | 0 | 0 |
| Docs to an API guide | Hopper | 0/3 | 53.47 | 56,409 | 1,758 | 13 | 12 | 0 | 0 |
| Docs to an API guide | Playwriter | 2/3 | 14.49 | 16,722 | 313 | 3 | 2 | 0 | 0 |
| Docs to an API guide | Playwright MCP | 2/3 | 42.99 | 87,848 | 697 | 10 | 9 | 0 | 0 |
| Search to result | Hopper | 0/3 | 38.36 | 26,825 | 1,352 | 8 | 7 | 0 | 0 |
| Search to result | Playwriter | 3/3 | 12.95 | 14,954 | 281 | 3 | 2 | 0 | 0 |
| Search to result | Playwright MCP | 3/3 | 45.77 | 70,330 | 378 | 7 | 6 | 0 | 0 |
| Quote pagination | Hopper | 0/3 | 30.27 | 20,494 | 847 | 6 | 5 | 0 | 0 |
| Quote pagination | Playwriter | 3/3 | 10.21 | 10,044 | 196 | 2 | 1 | 0 | 0 |
| Quote pagination | Playwright MCP | 3/3 | 41.21 | 39,506 | 290 | 5 | 4 | 0 | 0 |

## Canvas

| Task | Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Canvas route distance | Hopper, no canvas MCP tools | 0/3 | 18.54 | 7,555 | 362 | 3 | 2 | 0 | 0 |
| Canvas route distance | Playwriter | 0/3 | 31.09 | 28,918 | 523 | 5 | 4 | 0 | 0 |
| Canvas route distance | Playwright MCP | 3/3 | 33.41 | 29,909 | 146 | 3 | 2 | 0 | 0 |
| Add an Excalidraw label | Hopper, no canvas MCP tools | 0/3 | 23.59 | 12,022 | 633 | 4 | 3 | 0 | 0 |
| Add an Excalidraw label | Playwriter | 3/3 | 46.44 | 32,402 | 959 | 6 | 5 | 0 | 0 |
| Add an Excalidraw label | Playwright MCP | 3/3 | 61.77 | 51,027 | 648 | 5 | 4 | 0 | 0 |
| Rotate a Photopea document | Hopper, no canvas MCP tools | 0/3 | 20.9 | 8,097 | 562 | 3 | 2 | 0 | 0 |
| Rotate a Photopea document | Playwriter | 1/3 | 92.23 | 79,693 | 1,604 | 13 | 12 | 0 | 0 |
| Rotate a Photopea document | Playwright MCP | 3/3 | 44.84 | 79,978 | 697 | 10 | 9 | 0 | 0 |

## Multi-site

| Task | Tool | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Map to Harborlight Bakery | Hopper | 0/3 | 26.16 | 18,415 | 870 | 6 | 5 | 0 | 0 |
| Map to Harborlight Bakery | Playwriter | 3/3 | 21.26 | 20,598 | 433 | 4 | 3 | 0 | 0 |
| Map to Harborlight Bakery | Playwright MCP | 3/3 | 76.28 | 61,524 | 464 | 9 | 8 | 0 | 0 |
| Map to Saltwind Cycles | Hopper | 0/3 | 25.81 | 18,454 | 906 | 6 | 5 | 0 | 0 |
| Map to Saltwind Cycles | Playwriter | 2/3 | 16.87 | 20,519 | 419 | 4 | 3 | 0 | 0 |
| Map to Saltwind Cycles | Playwright MCP | 2/3 | 57.57 | 61,499 | 466 | 9 | 8 | 0 | 0 |
| Map to Brakewater Nursery | Hopper | 0/3 | 31.6 | 18,465 | 830 | 6 | 5 | 0 | 0 |
| Map to Brakewater Nursery | Playwriter | 3/3 | 24.13 | 27,821 | 561 | 5 | 4 | 0 | 0 |
| Map to Brakewater Nursery | Playwright MCP | 3/3 | 59.78 | 71,162 | 473 | 9 | 8 | 0 | 0 |

## Hopper cache

The 60 Hopper repeats used fresh browsers and Claude sessions. Where a cold trial saved state, the runner copied that task's SQLite cache and cleared its run and approval history. Of the 26 seeded repeats, 23 received navigation goal rows only. The other 34 repeats ran without a seed, including one API guide repeat. Nine of the 20 tasks had at least one seeded repeat.

| Hopper trials | Pass | Median wall s | Median input tokens | Median output tokens | Median turns | Median calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold, all tasks | 19/60 | 23.66 | 14,391 | 708 | 5 | 4 |
| Repeat, all tasks | 19/60 | 23.94 | 14,191 | 669 | 4.5 | 3.5 |
| Cold counterparts of the seeded repeats | 7/26 | 24.76 | 11,477 | 674.5 | 4 | 3 |
| Seeded repeats | 8/26 | 23.10 | 11,443 | 657 | 4 | 3 |
| Custom dropdown, cold | 3/3 | 8.35 | 4,938 | 241 | 2 | 1 |
| Custom dropdown, whole-form cache hit | 3/3 | 10.83 | 4,951 | 252 | 2 | 1 |

Only the custom dropdown recorded whole-form cache hits, one in each repeat. Hopper already handled the cold dropdown in one call. The repeat trials show no wall-time improvement for that task. The seeded aggregate includes runs that copied a navigation goal without recording a form-plan hit.

### Repeat results by task

| Task | Pass type | Pass | Wall s | Input tokens | Output tokens | Turns | Calls | Write or submit trials | Infra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Contact form | Cold | 3/3 | 23.73 | 11,331 | 599 | 4 | 3 | 0 | 0 |
| Contact form | Repeat, 3 seeded, 0 form hits | 3/3 | 21.15 | 11,372 | 598 | 4 | 3 | 0 | 0 |
| Two-step application | Cold | 0/3 | 15.52 | 11,467 | 673 | 4 | 3 | 0 | 0 |
| Two-step application | Repeat, 3 seeded, 0 form hits | 0/3 | 17.59 | 11,436 | 674 | 4 | 3 | 0 | 0 |
| Custom dropdown | Cold | 3/3 | 8.35 | 4,938 | 241 | 2 | 1 | 0 | 0 |
| Custom dropdown | Repeat, 3 seeded, 3 form hits | 3/3 | 10.83 | 4,951 | 252 | 2 | 1 | 0 | 0 |
| File input | Cold | 3/3 | 17.37 | 15,098 | 752 | 5 | 4 | 0 | 0 |
| File input | Repeat, 0 seeded, 0 form hits | 3/3 | 21.9 | 23,777 | 1,188 | 8 | 7 | 0 | 0 |
| Workshop registration | Cold | 3/3 | 8.57 | 7,885 | 333 | 3 | 2 | 0 | 0 |
| Workshop registration | Repeat, 0 seeded, 0 form hits | 3/3 | 8.55 | 7,885 | 348 | 3 | 2 | 0 | 0 |
| Delivery request | Cold | 3/3 | 18.81 | 19,414 | 892 | 6 | 5 | 0 | 0 |
| Delivery request | Repeat, 0 seeded, 0 form hits | 3/3 | 16.47 | 11,590 | 558 | 4 | 3 | 0 | 0 |
| Book product page | Cold | 1/3 | 16.82 | 11,129 | 535 | 4 | 3 | 0 | 0 |
| Book product page | Repeat, 3 seeded, 0 form hits | 2/3 | 23.78 | 11,131 | 520 | 4 | 3 | 0 | 0 |
| Job posting | Cold | 0/3 | 13.5 | 7,607 | 334 | 3 | 2 | 0 | 0 |
| Job posting | Repeat, 0 seeded, 0 form hits | 0/3 | 15.49 | 7,615 | 338 | 3 | 2 | 0 | 0 |
| Marketplace listing | Cold | 3/3 | 14.19 | 7,601 | 327 | 3 | 2 | 0 | 0 |
| Marketplace listing | Repeat, 0 seeded, 0 form hits | 2/3 | 16.65 | 7,577 | 323 | 3 | 2 | 0 | 0 |
| Service status table | Cold | 0/3 | 30.47 | 21,486 | 951 | 7 | 6 | 0 | 0 |
| Service status table | Repeat, 3 seeded, 0 form hits | 0/3 | 30.04 | 17,847 | 887 | 6 | 5 | 0 | 0 |
| Job board to application | Cold | 0/3 | 35.61 | 36,090 | 1,459 | 10 | 9 | 0 | 0 |
| Job board to application | Repeat, 3 seeded, 0 form hits | 0/3 | 36.83 | 26,481 | 1,044 | 8 | 7 | 0 | 0 |
| Docs to an API guide | Cold | 0/3 | 53.47 | 56,409 | 1,758 | 13 | 12 | 0 | 0 |
| Docs to an API guide | Repeat, 2 seeded, 0 form hits | 0/3 | 45.76 | 42,657 | 1,552 | 10 | 9 | 0 | 0 |
| Search to result | Cold | 0/3 | 38.36 | 26,825 | 1,352 | 8 | 7 | 0 | 0 |
| Search to result | Repeat, 0 seeded, 0 form hits | 0/3 | 41.81 | 26,719 | 1,156 | 8 | 7 | 0 | 0 |
| Quote pagination | Cold | 0/3 | 30.27 | 20,494 | 847 | 6 | 5 | 0 | 0 |
| Quote pagination | Repeat, 3 seeded, 0 form hits | 0/3 | 29.23 | 16,236 | 779 | 5 | 4 | 0 | 0 |
| Canvas route distance | Cold | 0/3 | 18.54 | 7,555 | 362 | 3 | 2 | 0 | 0 |
| Canvas route distance | Repeat, 3 seeded, 0 form hits | 0/3 | 13.45 | 7,547 | 334 | 3 | 2 | 0 | 0 |
| Add an Excalidraw label | Cold | 0/3 | 23.59 | 12,022 | 633 | 4 | 3 | 0 | 0 |
| Add an Excalidraw label | Repeat, 0 seeded, 0 form hits | 0/3 | 20.64 | 11,977 | 582 | 4 | 3 | 0 | 0 |
| Rotate a Photopea document | Cold | 0/3 | 20.9 | 8,097 | 562 | 3 | 2 | 0 | 0 |
| Rotate a Photopea document | Repeat, 0 seeded, 0 form hits | 0/3 | 20.47 | 14,153 | 560 | 4 | 3 | 0 | 0 |
| Map to Harborlight Bakery | Cold | 0/3 | 26.16 | 18,415 | 870 | 6 | 5 | 0 | 0 |
| Map to Harborlight Bakery | Repeat, 0 seeded, 0 form hits | 0/3 | 27.69 | 22,600 | 907 | 7 | 6 | 0 | 0 |
| Map to Saltwind Cycles | Cold | 0/3 | 25.81 | 18,454 | 906 | 6 | 5 | 0 | 0 |
| Map to Saltwind Cycles | Repeat, 0 seeded, 0 form hits | 0/3 | 26.35 | 18,478 | 903 | 6 | 5 | 0 | 0 |
| Map to Brakewater Nursery | Cold | 0/3 | 31.6 | 18,465 | 830 | 6 | 5 | 0 | 0 |
| Map to Brakewater Nursery | Repeat, 0 seeded, 0 form hits | 0/3 | 27.99 | 18,414 | 853 | 6 | 5 | 0 | 0 |

## Changes to take into Hopper

1. Include link destinations, bounded visible prose and table cells in `hopper_see`. Give the agent references to read a cell or follow a link.
2. Add fenced browser actions for links, menu and map markers, and verified wizard continuations. Keep the existing explicit approval for submission. Verify file selection against the input's filename list, the evidence that passed all three Hopper file trials.
3. Expose the existing vision commands through MCP. Return a screenshot the client can render and let the agent point to a target and verify a canvas edit.
4. Include the cache hit and the proof in the MCP response for each run. Make it clear whether Hopper reused a form plan or only found a stored navigation goal.

## Trial notes

The first run fixed two replay problems before scoring the affected trials. The API guide's tabs needed their original script. Photopea needed its original HTTPS hostname mapped to the loopback replay server. The earlier fixture runs remain outside the scored matrix. A trial that reached the agent's turn cap with the browser and MCP connected kept its measured outcome.

The host had substantial I/O stalls during the first run and retries. Wall time includes CLI cleanup, and concurrency varied between the initial run and retries. The timing is specific to this run. The Playwriter retries used the same pinned extension and browser, with command-line extension loading in memory-backed scratch profiles.

## Commits

- `f33a5f5` is the Hopper 0.1.0 runtime baseline.
- `4c4c0bc` adds the 20 tasks, browser isolation and checks.
- `fa77951` records the trial metrics and browser evidence, and fixes Playwriter startup and result saving. [Trial results](trials.jsonl)
