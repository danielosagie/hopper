# H12 browser replay benchmark

Hopper passed 98 of 100 catalog replay attempts with zero model calls. Its 98 scored catalog replays all passed. Two attempts timed out in the worker. The saved Facebook listing plan passed 0 of 100 offline replays. The catalog passed 5 of 5 live checks after replay. The ten-site benchmark remains incomplete. [Trial receipts](research/h12/trials.jsonl)

## Site coverage

The site list and input seed were frozen at `6820047`. The catalog, Lever and Facebook have scored trials. Facebook reused the November 27 C8 capture and passed the learning sample. The site outcomes below include the robots recheck after the restart. [Frozen list](bench/agents/heldout-h12/sites.json), [Capture receipts](research/h12/capture.json), [Robots recheck](research/h12/robots-recheck.jsonl)

| Site | Task | Outcome |
| --- | --- | --- |
| Greenhouse | Fill the public application | The static capture has the initial form. The capture removes the scripts that drive required pickers, and the form has no H12 field-by-field check. |
| Lever | Fill the Zoox application | 16 scored Playwright MCP trials passed. Hopper's learning session reached the turn limit with location and file unproven. |
| Ashby | Fill the public application | The initial document has no application controls. |
| Workday | Open Apply, choose manual application and fill | The first robots request returned HTTP 429. The recheck allowed the URL, which returned an HTML shell with no form. |
| SmartRecruiters | Open I'm interested and fill | The button has no link in the captured HTML. The application flow depends on JavaScript. |
| Facebook Marketplace | Fill a listing and stop before Next | Hopper filled the C8 offline learning sample. Its saved plan failed all 100 repeats at the category picker. The live robots policy disallows the listing path, and the form requires sign-in. |
| Craigslist | Fill a listing and stop before a write | The city redirects to a directory. The directory links to `post.craigslist.org/c/nyc`, which robots.txt disallows. |
| Scrape This Site | Filter hockey teams and read page two | Boston, the first frozen query, has one results page. The capture stopped there. |
| Web Scraper catalog | Open the category and read the first product | Hopper and both cold tools produced scored trials. The replay alternates between Laptops and Tablets, so those runs cover two query values. |
| Project Gutenberg | Use Advanced Search and read the match | The robots request returned HTTP 503 on capture and recheck. |
| Whatnot | Reserved listing slot | The listing form requires Daniel to sign in. |

## Replay and cold trials

H12 reused the H10 system prompt, Claude Code 2.1.332 with Opus 5.5 at low effort and a 12-turn limit, Chrome for Testing 158.0.8127.18, Playwright MCP 0.0.86, and Playwriter 0.13.0 with extension 0.0.180. Cold trials used a fresh browser profile and model session. Hopper replay reused a worker and opened a new Hopper session per input with its model disabled. Browser work ran in a loopback-only namespace. The scorer required the requested field read-backs or ordered catalog visits and exact extracted JSON. [Runner](bench/agents/run.mjs), [Replay worker](bench/agents/heldout-h12/replay.mjs), [Checks](bench/agents/heldout-h12/tasks.mjs)

The pass column uses scored trials. Attempts include infrastructure failures with receipts. Timing excludes infrastructure failures and uses nearest-rank p95. Calls and tokens are totals for the scored trials. The Hopper cost column includes the one-time learning bill. The time, call and token columns cover repeats. The learning table gives the rest. Cold cost per 100 projects the mean of scored trials at the list cost in the Claude receipt. Host I/O pressure varied across trials. [Metrics](research/h12/summary.json)

| Site and tool | Attempts | Pass | Median s | p95 s | Model calls | Input tokens | Output tokens | List USD per 100 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Catalog, Hopper replay | 100 | 98/98 | 1.61 | 26.92 | 0 | 0 | 0 | $0.068 |
| Catalog, Playwright MCP | 20 | 4/14 | 67.92 | 119.12 | 91 | 813,359 | 6,352 | $5.431 |
| Catalog, Playwriter | 20 | 18/18 | 13.27 | 65.13 | 57 | 309,098 | 6,405 | $2.405 |
| Facebook, Hopper replay | 100 | 0/100 | 0.29 | 0.96 | 0 | 0 | 0 | $0.125 |
| Facebook, Playwright MCP | 20 | 12/20 | 65.40 | 87.81 | 288 | 2,761,769 | 27,629 | $9.855 |
| Facebook, Playwriter | 20 | 10/20 | 58.31 | 78.14 | 205 | 1,329,189 | 39,572 | $8.465 |
| Lever, Playwright MCP | 20 | 16/16 | 51.70 | 101.67 | 118 | 1,359,291 | 19,289 | $10.716 |
| Lever, Playwriter | 20 | 20/20 | 26.00 | 30.56 | 69 | 531,766 | 22,596 | $6.899 |
| Hopper, measured sites pooled | 200 | 98/198 | 0.56 | 17.90 | 0 | 0 | 0 | $0.096 |
| Playwright MCP, measured sites pooled | 60 | 32/50 | 64.50 | 101.67 | 497 | 4,934,419 | 53,270 | $8.892 |
| Playwriter, measured sites pooled | 60 | 48/58 | 29.14 | 75.61 | 331 | 2,170,053 | 68,573 | $6.044 |

Ten scored catalog Playwright MCP trials failed the ordered-visit check. The scorer required four ordered document visits even when the answer contained the correct price and title. One infrastructure trial also incurred $0.023 in recorded list cost. The completed Lever trials used the revised form fixture and checks. An earlier prototype used a different question and produced 0 passes in 16 scored trials, so that batch stays out of the table. Playwriter recorded 14 infrastructure failures before the restart and 16 during a setup retry. The initial relay setting appended the port twice. The last 4 setup trials scored after the relay address changed. Later trials used an explicit loopback URL. The Playwriter catalog row uses the final cohort. The relay readiness change runs before the timed trial. The cold Facebook cohort uses the same C8 capture and form checks as the 100 replays. The safety checks recorded zero write or commit attempts. [Trial receipts](research/h12/trials.jsonl)

## Learning and break-even

| Site | Wall s | Model calls | Input tokens | Output tokens | List USD | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Catalog | 66.82 | 3 | 16,371 | 750 | $0.068 | The response put the working plan after prose. The original learner marked the extraction wrong, and replays used the plan from its final JSON line. |
| Lever | 90.20 | 13 | 132,821 | 5,020 | $0.250 | Turn limit. No usable plan. |
| Facebook Marketplace | 51.85 | 10 | 76,854 | 2,812 | $0.125 | Sample filled. Saved code failed its category choice. |
| Three learning attempts | 208.86 | 26 | 226,046 | 8,582 | $0.442 | |

The first route configuration attempts for Lever and Facebook add $0.107 in list cost, seven model calls, 36,903 input tokens, 1,888 output tokens and 66.75 seconds. Hopper refused the form entry URLs in that configuration. Including those attempts, recorded learning spend was $0.549. [Learning receipts](research/h12/learning.json)

On the catalog, Hopper's 66.82-second learning run takes 2 repeats to recover against the measured Playwright MCP median. The $0.068 learning cost takes 2 repeats to recover against the measured Playwright MCP mean of $0.054 per cold trial. The estimated Playwriter break-even is 6 repeats for time and 3 for list cost. These estimates use scored attempts. They exclude repair, live verification and worker startup. The pooled figures describe the recorded mix of sites. A ten-site break-even is unmeasured.

## Drift and live verification

The catalog variants rename Computers, change the first-product link class, and change the product price class. Each variant changed two captured documents and retains the captured output values. The saved script surfaced a Hopper action failure on all six drift attempts. The runner recorded the failure against the independent extraction check. The first two-input rechecks timed out on the starting page for Tablets. The final six-run rechecks passed both categories for each plan. The table includes the initial failures and all model repair spend. [Changed resource hashes](research/h12/capture.json), [Drift changes](bench/agents/heldout-h12/drift.mjs)

| Catalog change | Changed replay pass | Repair proof | Learning s | Calls | Input tokens | Output tokens | List USD |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Rename Computers to Computing | 0/2 | 0/2 on first plan, 1/2 on second plan, 1/2 on retry plan recheck, 6/6 on six-run recheck | 88.90 | 18 | 148,023 | 4,852 | $0.264 |
| Rename the first-product link class | 0/2 | 0/2 on first plan, 1/2 on second plan, 5/6 on six-run recheck | 65.19 | 15 | 116,848 | 3,844 | $0.206 |
| Rename the product price class | 0/2 | 1/2 on first plan, 1/2 on second plan, 0/2 on first plan recheck, 6/6 on six-run recheck | 63.53 | 15 | 128,515 | 3,886 | $0.211 |

After the catalog replays finished, all 5 of 5 live checks matched the offline results with verified safety and zero recorded write or submit attempts. The median was 9.92 seconds. An earlier batch passed one of five during navigation and browser delays. The other sites have no H12 drift or successful live dry runs. C8's two signed-in Facebook runs predate H12. [Live receipts](research/h12/trials.jsonl)

## Verification

The test runner used one worker. Bench exit 0, 3 passed, 0 failed, 0 cancelled, 1 skipped. Main has no terminal result after 83 passing checks and 9 observed failures. Docs has no terminal result. The first approval test also timed out at 45 seconds on starting commit `d044e54`. The canvas case requires optional local inputs. WSL recorded sustained disk I/O stalls during the run. The pool had 43.9 GB unallocated at the storage check. The serial approval-test timeouts block the merge and push. The commits remain on `h12`. [Verification receipts](research/h12/verification.json)
