# Form Compiler F14

Use fc as the shared dry-fill engine. In the matched sample, fc proved 147 supplied values and Scout proved 104 under fc's independent read-back. On the 15 forms both engines filled to the boundary, median elapsed time was 2.63 seconds for fc and 4.62 seconds for Scout. These numbers compare Scout's production fill path with a local replacement for its backend. [Per-field comparison](../../evidence/f14/summary.json)

F14 missed the 97% target. Fc proved 147 of 187 assigned values, or 78.6%, after checking that each value answered the question it landed in. The raw read-back matched 164 of 187, or 87.7%. F10 reported 92 of 101, or 91.1%, on a different set of forms. The six Greenhouse resume controls and one Personio control kept the PDF in the file input without showing a filename or progress indicator. Even if every other field had passed, those seven misses would cap this sample at 96.3%. [F10 receipts](../../evidence/f10/live.jsonl), [F14 fc receipts](../../evidence/f14/fc.jsonl), [Review corrections](../../evidence/f14/summary.json)

## The nine F10 misses

| F10 misses | Finding | F14 result |
| --- | --- | --- |
| Vercel, Figma, Discord, and Scale AI resumes | The file inputs held the 653-byte PDF. Each site lacked visible filename or progress evidence. | Fc now watches the nearest surviving wrapper as well as the file control. The offline replacement test proves the file when the wrapper shows its name. Greenhouse still produced no such receipt on six fresh forms. |
| Palantir recruiting source | The native dropdown calls its option Palantir Website. | Fc matches that employer-specific label and reads it back in the fresh Palantir form. |
| Wealthfront recruiting source | The choice list has Other followed by a separately labeled details field. | Fc uses Other only when it finds a single adjacent source details field in the same form. The fresh Wealthfront receipt proves both Other and Company website. |
| Vercel and Zoox recruiting source | The available choices lack an equivalent of Company website. The receipts show no scoped details field that can carry that answer. | Fc left both unproven. Vercel's receipt lists all 14 menu choices. Zoox's archived list shows Other followed by a separate question about recruiting events. |
| Wealthfront relocation | The form offers Open to relocating. | Fc now binds the wording and proves the selected label in the regression fixture. The fresh Discord role also proved its relocation question. |

[F10 field and picker receipts](../../evidence/f10/live.jsonl), [Wealthfront archived choices](../../evidence/f4/probe/runs/lever-wealthfront/probe.json), [Palantir archived choices](../../evidence/f4/probe/runs/lever-palantir/probe.json), [Zoox archived choices](../../evidence/f4/runs/lever-zoox/local.json), [F14 regression tests](../../test/f14.test.mjs)

## Proof by field kind

The denominator counts fields fc assigned a profile value to, as in F10. An employer question with no assignment contributes no field to the denominator. The reviewed column keeps an incorrect assignment in the denominator and removes its proof credit. This caught 17 false passes, including years of experience entered as availability, a postal address mistaken for a city, and a résumé attached to a second file control at Torus. The final code adds checks for the observed question and upload types. The live figures retain the original receipts. [Field-by-field review](../../evidence/f14/summary.json), [Binding rules](../../src/bind.mjs), [Proof](../../src/prove.mjs)

| Field kind | F10 reported | F14 raw read-back | F14 reviewed |
| --- | ---: | ---: | ---: |
| Text | 65/65 | 119/120 | 105/120 |
| Custom dropdown | 18/19 | 25/37 | 24/37 |
| Native dropdown | 2/3 | 5/6 | 4/6 |
| Radio group | 3/6 | 6/8 | 6/8 |
| File upload | 4/8 | 9/16 | 8/16 |
| Total | 92/101 | 164/187 | 147/187 |

Of the 40 reviewed misses, seven held the PDF without a site receipt, three recruiting-source menus produced no matching choice, and 17 held the wrong answer. The other 13 had no matching value on the page. They include anonymous dropdowns at Torus, employer-specific screening questions at Scale AI and Anthropic, and the calling code and work authorization at Tellent. The phone proof now distinguishes the same digits under different country codes. [Raw proof and actions](../../evidence/f14/fc.jsonl), [Semantic review](../../evidence/f14/summary.json)

## Head-to-head

The sample used six Greenhouse, six Lever, four Ashby, and four other systems. Both engines reached a visible submit boundary on 16 URLs. The four Ashby pages returned application shells. The CDN returned HTTP 403 for its robots file, so the browser refused its application manifest. Ashby's job-site robots file also disallows the API path F7 found necessary for form data. This run admitted no disallowed resource. The four other boundaries came from Personio, Pinpoint, Recruitee, and Rippling after the Workable, SmartRecruiters, and Teamtailor candidates failed to expose a submit boundary in the fence. [Ashby robots.txt](https://jobs.ashbyhq.com/robots.txt), [F7 Ashby receipts](../../evidence/f7/ashby-goals.jsonl), [F14 robots receipts](../../evidence/f14/robots.jsonl), [All paired attempts](../../evidence/f14/summary.json)

Each cell gives elapsed seconds, fields the engine reported filling, fields proved after review, and local model calls. Fc timing includes its final proof. Scout timing ends when its fill function returns. The proof column for Scout comes from fc's separate read-back. Time on a shell or aborted run is time to stop. A PDF retained by the input can count as filled while its proof is still missing. [Fc receipts](../../evidence/f14/fc.jsonl), [Scout receipts](../../evidence/f14/scout.jsonl)

| Form | System | Fc seconds / filled / proved / calls | Scout seconds / filled / proved / calls | Proved by fc alone |
| --- | --- | --- | --- | --- |
| Vercel | Greenhouse | 5.46 / 11 / 10 / 1 | 22.17 / 9 / 9 / 2 | City |
| Figma | Greenhouse | 1.75 / 12 / 10 / 0 | 8.51 / 9 / 7 / 1 | City, cover letter, preferred name |
| Discord | Greenhouse | 2.37 / 12 / 11 / 0 | 9.08 / 9 / 9 / 2 | City, relocation |
| Scale AI | Greenhouse | 3.53 / 11 / 10 / 1 | 16.84 / 10 / 9 / 2 | City |
| Anthropic | Greenhouse | 3.21 / 12 / 8 / 1 | 25.12 / 11 / 7 / 2 | Cover letter |
| Cloudflare | Greenhouse | 2.24 / 11 / 9 / 1 | 7.63 / 9 / 8 / 1 | City |
| Wealthfront | Lever | 3.88 / 13 / 11 / 1 | 4.33 / 9 / 7 / 2 | Location, company, website, recruiting source |
| Palantir | Lever | 4.44 / 14 / 14 / 1 | 1.03 / 0 / 0 / 0 | All 14 |
| Zoox | Lever | 2.37 / 11 / 10 / 1 | 4.00 / 7 / 7 / 1 | Location, company, preferred full name |
| CMG | Lever | 1.68 / 11 / 11 / 0 | 1.96 / 6 / 6 / 1 | Location, company, two website fields, cover letter |
| Coupa | Lever | 2.63 / 12 / 12 / 1 | 4.62 / 12 / 9 / 2 | Location, company, website |
| Veeva | Lever | 2.30 / 9 / 9 / 1 | 2.43 / 8 / 7 / 2 | Location, company |
| Ramp Research | Ashby | 2.80 / 0 / 0 / 0 | 2.79 / 0 / 0 / 0 | Application shell |
| Ramp Procurement | Ashby | 2.26 / 0 / 0 / 0 | 2.26 / 0 / 0 / 0 | Application shell |
| Linear Product | Ashby | 2.20 / 0 / 0 / 0 | 2.27 / 0 / 0 / 0 | Application shell |
| Linear Relations | Ashby | 2.18 / 0 / 0 / 0 | 2.18 / 0 / 0 / 0 | Application shell |
| NanoTemper | Personio | 2.92 / 7 / 5 / 1 | 3.16 / 7 / 5 / 1 | None |
| Pinpoint | Pinpoint | 2.42 / 4 / 4 / 1 | 2.61 / 4 / 4 / 1 | None |
| Tellent Customer Success | Recruitee | 3.86 / 5 / 4 / 1 | 3.59 / 5 / 4 / 2 | None |
| Torus | Rippling | 12.96 / 17 / 9 / 1 | 31.43 / 13 / 6 / 2 | Resume, company, location |
| Total | 20 URLs | 172 / 147 / 13 | 128 / 104 / 24 | 43 fields |

Scout had no exclusive field in the reviewed independent proof. On NanoTemper, Scout's own read-back reported success for Two weeks on Available from. Fc had incorrectly assigned that field its years-of-experience value, and the independent comparison omitted Scout's alternate key. I kept the claim out of the proof count and corrected the comparison to check compatible keys from either engine. Palantir's university dropdown exceeded Scout's 300-option cap and stopped its reader before the first edit. Fc proved 14 other values on that page. Fc also proved five Greenhouse city pickers and the six Lever current-location pickers. Scout received permitted results from the same location endpoint on several runs and proved none of those pickers. [Scout NanoTemper, Palantir, and location receipts](../../evidence/f14/scout.jsonl), [Comparison bridge](../../test/f14-scout/bridge.mjs)

## Scout setup and safety

I archived Scout extension commit `dabe0e9e17e9a39f444991688aaa2bd3d5e1b3f5` into a scratch directory. I called its production `prepareApply` function in an isolated Chromium world inside the same fc navigation fence. The bridge ran Scout's real CDP and main-world input handlers against the fenced page. It replaced Chrome storage, downloads, locks, and tab messaging with local equivalents. The downloads shim accepted only the 653-byte fixture. [Scratch bundle entry](../../test/f14-scout/content.ts), [Worker entry](../../test/f14-scout/worker.ts), [Bridge](../../test/f14-scout/bridge.mjs)

The `scout.page` replacement returned Taylor Fixture's synthetic profile. `scout.selectJob` returned a synthetic job context with only the supplied cover text for matching prompts. `scout.recipe` used Scout's cache with an empty recipe service. `scout.plan` ran fc's pinned local Qwen against Scout's snapshot and its profile keys. It returned the synthetic resume binding for fields explicitly labeled as resumes. `scout.resume` returned the fixture PDF. `scout.questions` returned no job and `scout.report` returned a null application ID. Model counts measure local inference. The test used no Scout account, profile, key, backend, or saved recipe. [Profile fixture](../../fixtures/profile.json), [Local backend replacements](../../test/f14-scout/bridge.mjs), [Model receipts](../../evidence/f14/model.jsonl)

The selected 20 URLs each loaded once per engine and all 40 audits verified zero commit clicks, form submits, and released writes. The other receipts preserve the initial setup failure and a JazzHR Scout retry after the bridge supplied a stale tab URL. One extra Tellent run hit two blocked clicks on Yes under a focusable application panel. The audit conservatively flagged the panel's descendant Send label. The subsequent guard change reads the panel's own label and still refuses its submit button. All 59 comparison and alternate browser runs released zero writes and had zero form-submit events. The load ledgers show at most three document loads per URL. [Final load ledger](../../evidence/f14/load-budget.jsonl), [Pilot load ledger](../../evidence/f14/pilot/load-budget.jsonl), [Click guard and regression](../../extension/click-policy.js), [Guard test](../../test/f14.test.mjs)

## Code comparison

| Area | Fc | Scout |
| --- | --- | --- |
| Page reading | CDP DOM snapshots include frames, rendered controls, and a bounded set of event listeners. The compiler assigns control IDs and keeps groups and sections. | The content reader walks DOM documents, resolves labels and proxies, stamps field IDs, and hashes field kinds and labels. A large list can abort the full snapshot. |
| Option choice | The binder maps profile keys. The actor ranks exact labels over allowed variants and refuses ties. Employer-specific names and the scoped Other follow-up handled two F10 source misses. | Scout builds a plan from recipes and profile keys, then asks its mapper about unresolved fields. The filler normalizes labels, retries strategies, and checks retained selections. |
| Dropdowns | The actor uses native setters and opens custom options close to their owners. A declared city query admits a single pinned GET before the fence closes again. | Scout tries clicks, search, and key strategies, with trusted CDP input when required. Longer strategy waits raised elapsed times on the Greenhouse cases. |
| Files | Fc captures the file name and byte count at selection, then checks for a new filename or progress signal in the upload area. The network stays closed to file transfer. | Scout's main-world file setter uses DataTransfer. Its CDP path stages bytes on disk for native file input. Its checks accept a matching retained file or a rendered filename after replacement. Greenhouse shows why those are different proof levels. |
| Caching | Fc caches whole forms and sections by structure, caches picker strategies, and repairs changed sections before proof. | Scout caches recipes by ATS, host, signature, and tenant for 24 hours. It also caches option choices and invalidates recipes after a changed report. The local recipe stub supplied no production recipes, so this run measures no warm Scout recipe advantage. |
| Proof | Fc reads the live controls independently of the actor and records the guard audit. The review identified cases where equality alone overstated correctness. | Scout checks its own edits, waits for rerenders, and keeps a separate review and send policy. Its own upload result is weaker than fc's site receipt when the file input survives. |

Scout's `src/auto-fill.ts` stores the Autofill switch and its last outcome. The measured fill path calls `src/content/reader.ts`, `src/content/plan.ts`, and `src/content/filler.ts`. The content and worker entries identify the other imported files in the archived revision. [Fc compiler](../../src/infer.mjs), [Fc actor](../../src/act.mjs), [Fc cache and proof](../../src/browser.mjs), [Scout content entry](../../test/f14-scout/content.ts), [Scout worker entry](../../test/f14-scout/worker.ts)

## Recommendation

Use fc for page reading, binding, field proof, and the browser fence. Keep Scout's candidate profile, review, and job workflow in Scout. Reuse Scout's native hit testing and keyboard fallbacks in fc for custom pickers where a measured failure calls for them. This lane already borrowed the idea of checking a surviving upload wrapper after React replaces the input. Carry the two proof levels into the shared API so Scout can show a retained file and separately show whether the site displayed it. Keep the local-model comparison as a baseline and measure production Scout recipes and approved fixture parity before switching live callers. [Comparison receipts](../../evidence/f14/summary.json), [File proof](../../extension/file-policy.js), [Approval fixture review](REPORT-F13.md)

## Commits

The full test suite passed all 86 tests on the final implementation. [Test log](../../evidence/f14/tests.log)

- `1170bbe` Improve dry application field binding and proof
- `db28768` Scope resume selection to the resume field
- `Record the public dry-fill comparison` adds this report and the receipts.
