# Form Compiler Earth and Maps

## Browser policy

Fc checks robots.txt for agent-chosen documents, document redirects and bulk reads. Page-initiated scripts, styles, fonts, images, tiles and XHR GETs load under the network fence. The admitted Google Earth launcher can make one same-origin handoff to its versioned renderer. Direct navigation to the renderer still checks robots.txt. The Maps search response uses an attachment header. Fc removes it from subresource responses before handing them to Chromium and blocks document downloads. Live browser actions start at least one second apart. The request audits record zero released writes. [Threat model](../../THREAT-MODEL.md) · [Policy tests](../../evidence/f33/policy-tests.log)

## Google Earth

Earth flew and zoomed over Atlanta, searched for coffee businesses, and opened three cards there. The Chicago replay used a fresh scratch profile, reached the city and opened two cards with the same `flyTo`, `search` and `readCard` steps. Both cities used zero grounding calls. The scripted replay uses Earth's public search URLs and checks the camera coordinates and the card. I checked all five screenshots, including the Chicago address that OCR missed when the announcement overlapped the card. [Atlanta flight](../../evidence/f33/earth-atlanta-flight.png) · [Chicago result pins](../../evidence/f33/earth-chicago-results.png) · [Skills](../../test/f33/earth.mjs) · [Card data](../../evidence/f33/earth-cards.json) · [Atlanta replay](../../evidence/f33/earth-atlanta-cards.jsonl) · [Chicago replay](../../evidence/f33/earth-chicago-cards.jsonl)

| City | Business | Address |
| --- | --- | --- |
| Atlanta | [Black Coffee Atlanta](../../evidence/f33/earth-atlanta-black-coffee-card.png) | 1800 Jonesboro Rd SE Ste C, Atlanta, GA 30315 |
| Atlanta | [Harbor Coffee](../../evidence/f33/earth-atlanta-named-2.png) | 331 Elizabeth St NE Ste c, Atlanta, GA 30307 |
| Atlanta | [Green Beans ATL](../../evidence/f33/earth-atlanta-named-3.png) | 760 United Ave SE Ste 4, Atlanta, GA 30312 |
| Chicago | [Gaslight Coffee Roasters](../../evidence/f33/earth-chicago-named-1.png) | 2385 N Milwaukee Ave, Chicago, IL 60647 |
| Chicago | [Dark Matter Coffee - The Mothership](../../evidence/f33/earth-chicago-named-2.png) | 738 N Western Ave, Chicago, IL 60612 |

## Atlanta lead list

The requested Maps search yielded 19 named listings after scrolling. Fc recorded 16 full cards and attempted each listed website. Three cards timed out. The search included cafés as well as roasters. The CSV keeps the F30 columns and adds the rating, its source and its proof at the end. It has 16 ratings, 16 addresses, 16 website links and 11 phone numbers. Four rows have public emails and six have verified contact forms. Three of the listed websites stopped at a robots.txt redirect. One returned HTTP 404 and one displayed a site restriction. Blank fields mark values I could not verify. [Lead CSV](../../evidence/f33/atlanta-roasters.csv) · [Maps receipts](../../evidence/f33/maps-run.jsonl) · [Website receipts](../../evidence/f33/leads-run.jsonl)

The Overpass request returned HTTP 200 after robots admission. Six results matched Maps locations. The review added For Five Coffee Roasters, Chrome Yellow Trading Co. and Bellwood Riverside using their recorded locations and names. I checked the first ten captured rows against Maps screenshots, website evidence and the Overpass records. All 61 populated values had matching proof after review. For Chrome Yellow I used the general inbox shown on its contact page. [Ten-row check](../../evidence/f33/lead-hand-check.json) · [Overpass response](../../evidence/f33/overpass.json) · [Card screenshots](../../evidence/f33/maps-cards/) · [Reviewed dashboard](../../evidence/f33/leads-dashboard-reviewed.png)

## Grounding

All four models received the same 20 targets. The key includes six targets from F30 and 14 new targets. The new Excalidraw and Photopea targets reuse F30 screenshots. A point inside the saved box counted as a hit. The absent target required both coordinates to be -1. Wall time includes the model request and excludes server startup. Consecutive prompts on the same screenshot could reuse image tokens. First inference was sensitive to disk load. [F30 key](../../test/f30/grounding-key.json) · [New targets](../../test/f33/grounding-key.json)

| Model | Present | Absent | Total | Median wall time |
| --- | ---: | ---: | ---: | ---: |
| ShowUI 2B Q4_K_M | 13/19 | 0/1 | 13/20 | 0.53 s |
| UI-TARS 1.5 7B Q3_K_M | 3/19 | 0/1 | 3/20 | 1.48 s |
| Qwen2.5-VL 3B Q4_K_M | 3/19 | 0/1 | 3/20 | 2.30 s |
| Claude Opus 5.5 | 19/19 | 1/1 | 20/20 | 10.13 s |

ShowUI now grounds screenshots first in the CLI. The run used the Qwen2-VL 2B Q8_0 projector and about 2.1 GiB of additional GPU memory after inference. UI-TARS used about 5.0 GiB. Qwen used about 3.7 GiB when sampled before shutdown and returned unparseable output on 16 targets. With `--cloud-fallback`, Opus runs when the local model fails to return a valid point or a checked click leaves the screenshot unchanged. [ShowUI results](../../evidence/f33/showui.jsonl) · [UI-TARS results](../../evidence/f33/uitars.jsonl) · [Qwen results](../../evidence/f33/qwen-new.jsonl) · [Opus results](../../evidence/f33/opus-new.jsonl) · [GPU receipts](../../evidence/f33/model-gpu.log) · [ShowUI model card](https://huggingface.co/showlab/ShowUI-2B) · [Qwen2-VL projector](https://huggingface.co/ggml-org/Qwen2-VL-2B-Instruct-GGUF/blob/main/mmproj-Qwen2-VL-2B-Instruct-Q8_0.gguf) · [UI-TARS model card](https://huggingface.co/ByteDance-Seed/UI-TARS-1.5-7B)

## Video and verification

The 3m 51.20s master and the 30-second highlight use headed WSLg Chromium recordings from scratch profiles. The cursor is marked on the Earth, Maps and contact-page footage. A dashboard stretch runs at 2x with a speed label. The video shows the dashboard filling during collection. The CSV includes the later hand review. FFmpeg decoded both H.264 cuts. [Master cut](../../evidence/f33/earth-leads.mp4) · [30-second highlight](../../evidence/f33/highlight.mp4) · [Timeline](../../evidence/f33/timeline.json) · [Media checks](../../evidence/f33/media-check.json)

The 11-test focused suite passed. The new test for Opus fallback after a checked local miss passed with the policy tests. One existing canvas test timed out while launching Chromium and passed on its own rerun. Peak sampled swap was about 36%. The model servers stopped. [Final tests](../../evidence/f33/final-tests.log) · [Focused tests](../../evidence/f33/tests.log) · [Fallback test](../../evidence/f33/verified-fallback.log) · [Canvas rerun](../../evidence/f33/canvas-rerun.log) · [Dry replay rerun](../../evidence/f33/dry-replay-rerun.log) · [Model shutdown](../../evidence/f33/model-gpu.log)

## Commits

- `abe0e5a` Apply robots checks to agent navigation and bulk reads
- `Record Earth, Maps and grounding results` adds the live evidence, review, benchmark and cuts.
