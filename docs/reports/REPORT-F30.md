# Form Compiler F30

Fc drew and exported a labeled Excalidraw diagram, reproduced a 1.9 km OpenStreetMap walking route, and inverted a synthetic asset in Photopea. All three saved skills passed on a second run. Google Earth stopped at a disallowed renderer path. Google Maps returned an error on both searches. The fallback lead CSV contains 11 Atlanta-area roasters with first-party website or OpenStreetMap proof. [Challenge recordings](../../evidence/f30/mastery.mp4) · [Lead CSV](../../evidence/f30/atlanta-roasters.csv)

## Vision layer

`fc vision` starts a scratch Chromium browser and uses the existing CDP DOM snapshot and page compiler. It tries a compiled DOM label first. On a miss it can send a screenshot to the configured local vision model and validate the returned viewport point and reason. CDP sends clicks, drags, wheel events, keys and pinch gestures. Fc checks visible text, the URL or changed pixels in a region. The CLI can save before and after screenshots.

The map intents are `flyTo(place)`, `zoom(level)`, `pan(dx, dy)` and `readVisibleLabels()`. The actor uses Earth camera URLs, Google Maps search and camera URLs, and OpenStreetMap hash state where available. It falls back to a drag when the URL has no usable camera state. The Earth zoom conversion maps a level to camera range in meters. The renderer block prevented a live check of that conversion.

A saved skill has the starting URL, viewport, anchors, relative moves and per-step checks. Replay tries the DOM and OCR before a model call. A failed action can retry with a model point if the screenshot stayed the same. The dashboard reads per-value lead evidence from the local service's state directory. The CSV includes a source URL and captured proof beside each populated value. [CLI](../../cli/vision.mjs) · [Vision actor](../../src/vision.mjs) · [Map intents](../../src/vision-maps.mjs) · [Leads snapshot](../../evidence/f30/leads.json)

## Grounding comparison

Both models received the same six screenshot targets at 1200 × 780. The target boxes and the absent target were written before scoring. A point inside its box counted as a hit. The absent target required two coordinates of −1. Wall time includes the CLI or HTTP request. The local server was loaded before timing.

| Model | Present targets | Absent target | Total | Median wall time | Range |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen2.5-VL 3B Q4_K_M | 3/5 | 0/1 | 3/6 | 0.62 s | 0.42–1.51 s |
| Claude Opus 5.5 | 5/5 | 1/1 | 6/6 | 8.46 s | 7.62–10.68 s |

Qwen missed the red OpenStreetMap pin and returned invalid JSON for both Photopea prompts. Llama.cpp's constrained JSON grammar had failed on those screenshots during the first pass. Removing the constraint preserved the other local results. The initial Opus CLI run sometimes wrapped JSON in prose. The scored run used the CLI's JSON schema and `claude -p --model claude-opus-5-5`. It read only each supplied image. The Excalidraw sequence also sent one screenshot of its synthetic drawing. The form profiles were outside the vision browser and model requests. [Frozen key](../../test/f30/grounding-key.json) · [Local results](../../evidence/f30/model-local.jsonl) · [Opus results](../../evidence/f30/model-opus.jsonl)

The RTX 2070 Super reported 5,422 MiB in use before the local server stopped and 1,491 MiB after it stopped. The difference was 3,931 MiB. The health port closed. [GPU and shutdown receipt](../../evidence/f30/model-shutdown.json) · [Qwen quantization and projector](https://huggingface.co/DhruvalLabs/Qwen2.5-VL-3B-Instruct-GGUF)

## Live challenges

All challenge footage uses headed Chromium on WSLg with fresh scratch profiles. Each external browser allows GETs through a path-level robots.txt check and blocks form submission and other request methods. The runs recorded zero released writes. The displayed login links in public app navigation stayed untouched. No challenge entered a CAPTCHA or a sign-in flow. [Initial path checks](../../evidence/f30/robots.jsonl) · [Live probes](../../evidence/f30/live-probes.jsonl)

| Challenge | Verified result | First run | Second run | Model calls, local / Opus |
| --- | --- | ---: | ---: | --- |
| Google Earth | Atlanta and Chicago both stopped before the renderer. No flight, label scan or business card. | 0.69 s to block | 0.13 s to block in Chicago | 0 / 0 |
| Atlanta lead list | Both Maps searches returned an error. The website and Overpass fallback populated the dashboard. | 99.89 s for the first-party site collection | 18.59 s to replay the 11 reviewed rows from saved proof | 0 / 0 on each run |
| Excalidraw | Both PNGs contained the two labeled boxes and arrow. The export check verified the PNG header, width and OCR labels. | 26.61 s including export | 16.29 s including export | 0 / 1 first, 0 / 0 replay |
| OpenStreetMap | OSRM walking directions displayed 1.9 km and 26 minutes between City Hall and Centennial Olympic Park. | 9.54 s | 2.45 s | 0 / 0 on each run |
| Photopea | Both runs inverted the synthetic asset. Red and white samples changed to cyan and black. | 12.77 s | 4.27 s | 0 / 0 on each run |

Earth admitted both city URLs and then sent the browser to `/static/multi-threaded/versions/20261112_1200_RC02/index.html`. The current Earth policy disallows `/static`. Atlanta also received a camera URL during the earlier probe. It reached the same restriction. The block prevented training an Earth skill or recording a flight. [Earth receipts](../../evidence/f30/earth-run.jsonl) · [Atlanta](../../evidence/f30/earth-atlanta.png) · [Chicago](../../evidence/f30/earth-chicago.png) · [Earth robots.txt](https://earth.google.com/robots.txt)

Excalidraw used an Opus point to select the canvas's Intake label. On replay Tesseract found Intake in the screenshot, and Fc reused the toolbar and export anchors. The first export attempt opened a native save dialog. The completed runs used the browser's download fallback and deselected the final text object to export the whole scene. [First PNG](../../evidence/f30/diagram.png) · [Replay PNG](../../evidence/f30/diagram-replay.png) · [Export screenshots and timing](../../evidence/f30/excalidraw-run.jsonl) · [Saved skill](../../evidence/f30/excalidraw.skill.json) · [Excalidraw file picker fallback](https://plus.excalidraw.com/blog/browser-fs-access)

OpenStreetMap's robots rules disallowed the standard tiles and Nominatim search. I geocoded 55 Trinity Avenue SW and 265 Park Avenue West NW with two admitted Census requests. The OpenStreetMap directions page drew the route and displayed the distance with the basemap absent. Replay checked the distance through the same route URL. [Route screenshot](../../evidence/f30/osm-first-route.png) · [Replay screenshot](../../evidence/f30/osm-replay-route.png) · [Saved skill](../../evidence/f30/osm.skill.json) · [Geocode receipts](../../evidence/f30/route-geocodes.jsonl) · [Official addresses](https://www.atlantapd.org/about-apd/advanced-components/facility-directory-table-list) · [Census geocoder](https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html)

I chose Photopea because a business can use it to check how a product asset looks against a dark storefront background. Fc opened a local synthetic two-color PNG and used the Image menu anchor and relative offsets. The final crop changed across 99.97% of sampled pixels. Both runs independently sampled the two colors before and after the operation. An earlier keyboard shortcut selected the eyedropper. A first-run file-picker timeout cleared when the runner waited for the button to accept a click. [Before](../../evidence/f30/photopea-first-before.png) · [After](../../evidence/f30/photopea-first-invert.png) · [Pixel receipts](../../evidence/f30/photopea-run.jsonl) · [Saved skill](../../evidence/f30/photopea.skill.json)

## Lead proof and hand check

The two admitted `/maps?q=` searches displayed "Server error. Please try again later." The browser also blocked paths disallowed by the Maps tile policy. Both searches yielded zero cards. The CSV therefore has no Google Maps card proof. The collection then read 19 first-party documents for 12 candidate businesses. Portrait's cafe page displayed a site restriction and its contact URL returned 404. The fallback kept 11 rows after review. [Maps screenshot](../../evidence/f30/maps-first.png) · [Site collection](../../evidence/f30/leads-run.jsonl) · [Reviewed dashboard](../../evidence/f30/leads-dashboard-reviewed.png) · [Google robots.txt](https://www.google.com/robots.txt)

Overpass at Private.coffee timed out. The same cross-check, narrowed to candidate names, succeeded with the North America instance at dresel.systems. Seven rows have a named OpenStreetMap element. Four have the same street address in the website and map evidence. The remaining three have a name match and coordinates. Four rows have a blank OpenStreetMap field. The CSV has seven emails, eight phone numbers and three verified contact-form URLs. No contact forms or messages were sent. [Overpass requests](../../evidence/f30/overpass-receipt.jsonl) · [OpenStreetMap result](../../evidence/f30/overpass.json) · [Overpass public instances](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances)

I checked the first ten reviewed rows in alphabetical order against the captured sites and Overpass records. All 53 populated fields had matching evidence after review. The review added three rows the first pass missed, used the Dancing Goats Midtown phone and expanded San Francisco Coffee's address from its footer. The Opo page showed a phone link with different digits from the displayed number. The CSV uses the displayed number and leaves the form field blank because the capture did not show its controls. The denominator is the 53 populated fields. [Ten-row check](../../evidence/f30/lead-hand-check.json) · [Public page captures](../../evidence/f30/captures/) · [Dashboard replay](../../evidence/f30/leads-replay.jsonl)

## Video and verification

The 3m 30.68s cut and 30.00s highlight use WSLg captures. The orange circle marks CDP cursor movement. Each chapter shows the recorded start load and swap. One lead collection segment runs at 2× and carries a speed label. The cut shows the Earth and Maps blockers and the first-party evidence appearing in the dashboard. Both files are 1280 × 900 H.264. FFprobe verified their durations and FFmpeg decoded both without an error. [Master cut](../../evidence/f30/mastery.mp4) · [Highlight](../../evidence/f30/highlight.mp4) · [Timeline](../../evidence/f30/timeline.json) · [Media checks](../../evidence/f30/media-check.json)

The local vision server stopped. Observed swap stayed below 31%, and the browser and model runners check for a pause above 90%. [Shutdown](../../evidence/f30/model-shutdown.json)

All four focused tests passed. The offline map exercise verified the four map intents, a CDP wheel event and a CDP pinch. The full serial suite passed 121 of 122 tests. The existing file-selection test reported `unproven` during that run and passed on its own rerun. [Focused tests](../../evidence/f30/focused-tests.log) · [Typed intents](../../evidence/f30/typed-intents.jsonl) · [Serial suite](../../evidence/f30/tests.log) · [File-selection rerun](../../evidence/f30/file-selection-rerun.log)

## Commits

- `1d78701` Add verified canvas actions and map skills
- `Record canvas challenges and lead evidence` adds this report, the live receipts, and the two cuts.
