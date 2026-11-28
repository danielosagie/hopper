# Form compiler F17

Fc proved 166 of 174 fields it edited on the first visit across 20 fresh public forms, or 95.4%. It wrote zero wrong answers. Counting the three menus where fc found no matching option, the result was 166 of 177 planned assignments, or 93.8%. Fc returned a need for all 223 unproved fields. Eight needs in the earlier Rippling runs used placeholders or generated labels because the reader had yet to recover their question text. [Scores](../../evidence/f17/summary.json), [first visits](../../evidence/f17/first.jsonl)

The second visit proved 135 of 145 edited fields. Three Rippling forms lost their controls during hydration, and two Recruitee forms kept the résumé without showing it. After adding a hydration wait for these pages, a fresh Rippling form proved 11 of 11 on both visits and repaired three cache sections on replay. The table keeps the original 20-form cohort intact. [Second visits](../../evidence/f17/second.jsonl), [follow-up form](../../evidence/f17/hydration-cases.json)

## Scores

| Measure | F14 | F17 first visit | F17 after Opus |
| --- | ---: | ---: | ---: |
| Public URLs in cohort | 20 | 20 | 20 |
| URLs with a compiled form | 16 | 20 | 20 |
| Raw read-back / assigned | 164/187 (87.7%) | 166/177 (93.8%) | 135/165 (81.8%) |
| Reviewed proof / assigned | 147/187 (78.6%) | 166/177 (93.8%) | 135/165 (81.8%) |
| Reviewed proof / edited | | 166/174 (95.4%) | 135/145 (93.1%) |
| Assigned keys matching the reviewed answer key | | 177/177 | 165/165 |
| Needs returned | 39 | 223 | 254 |
| Wrong answers | 17 | 0 | 0 |

F14 returned needs for required questions without a supplied answer. F17 also returns needs for optional questions and assigned values that the page could not prove. The F14 receipts give the compatible denominator of all assignments. F17's edit denominator counts completed field actions and matching read-backs. It includes files retained without a site receipt. [F14 review](REPORT-F14.md), [F14 receipts](../../evidence/f14/fc.jsonl), [F17 scoring code](../../test/score-f17.mjs)

| Field kind | F14 reviewed / assigned | F17 first reviewed / assigned | F17 replay reviewed / assigned |
| --- | ---: | ---: | ---: |
| Text | 105/120 | 125/125 | 101/117 |
| Custom dropdown | 24/37 | 24/25 | 20/21 |
| Native dropdown | 4/6 | 2/4 | 2/4 |
| Radio group | 6/8 | 6/6 | 6/6 |
| File upload | 8/16 | 9/17 | 6/17 |

I wrote the key for each form from its read-only question inventory while its first browser session stayed open. Each run records the key's SHA-256 hash. The scorer checks the final page receipt, the expected data key, and the value in the synthetic profile. My first frozen key omitted the LinkedIn and website rows on Scale AI despite both labels appearing in the preflight inventory. The original key scores 164/177 on the first visit and flags those two answers. The explicit errata corrects both labels and preserves the original score. A Discord demographic consent checkbox appeared after the inventory and returned a need. Eight first-visit question labels could not be matched to a second-visit label after the Rippling controls changed. [Question inventories](../../evidence/f17/questions.jsonl), [frozen keys](../../evidence/f17/answer-key.json), [Coupa key](../../evidence/f17/replacement-key.json), [Torus key](../../evidence/f17/final-key.json), [label errata](../../evidence/f17/label-errata.json)

## What caused the 17 F14 wrong answers

The F14 binding receipts attribute one to the rules and 16 to the local model. The evidence below uses the question or control label recorded in those receipts. [F14 bindings and actions](../../evidence/f14/fc.jsonl), [F14 semantic review](../../evidence/f14/summary.json)

| Form and field | Chosen by | Cause |
| --- | --- | --- |
| Figma, authorized to work in the country for which you applied | Rule | The authorization keyword accepted the profile's Yes for the London role. The rule lacked the role's jurisdiction. |
| Anthropic, earliest start | Model | It chose five years of experience for an availability question. |
| Anthropic, experience selling API or technical products | Model | It used the general experience count for a specific skill and a written explanation. |
| Anthropic, why Anthropic | Model | It used the generic cover note for an employer-specific answer. |
| Cloudflare, legal name if different | Model | It repeated the ordinary full name in a conditional alternate-name field. |
| Wealthfront, location you are applying for | Model | It treated current residence as a choice of job location. |
| Wealthfront, major field of study | Model | It used the years-of-experience count for a subject of study. |
| Zoox, export control and citizenship | Model | It used current residence for citizenship, residency status, and dates. |
| NanoTemper, available from | Model | It chose five years where the profile supplied Two weeks. |
| Torus, second file input | Model | Both native controls reported the same accepted extensions. It attached the PDF to the cover-letter control as well as the résumé control. |
| Torus, preferred name if different | Model | It assumed the profile's first name was a separate preferred name. |
| Torus, desired pay range | Model | It gave a single salary for a range. |
| Torus, field near the mission link | Model | It mapped help text to the GitHub URL. |
| Torus, field near the values link | Model | It mapped help text to the LinkedIn URL. |
| Torus, your address | Model | It entered the city in the street-address question. |
| Torus, field-83 | Model | It assigned the state to a generated field label. |
| Torus, control read back as No | Model | It placed the email in a control whose binding label was a generated token. |

## Binding and menus

Rules, model proposals, and saved plans use the same question and value checks. A years key requires a count and a general experience question. A city key requires a city-shaped string and a city question. An authorization key requires a compatible jurisdiction and scope. A résumé requires an identified résumé control. The binder leaves employer questions, missing qualifications, and ambiguous control labels open. The live Personio availability fields both retained Two weeks. The new Torus form proved the nearby United States work-authorization question and surfaced its separate expiry question. [Binding checks](../../src/bind.mjs), [regression tests](../../test/f17.test.mjs), [live proof](../../evidence/f17/first.jsonl)

Native menus compare displayed labels. The actor opens custom menus within their owner, checks whether the option matches, and gives the question and visible options back when it cannot choose. Vercel's source menu reported all 14 options and remained unselected. The two Personio source menus offered social media, recommendation, university, recruiting events, job websites, and Other. Both stayed at Please select. Wealthfront provided a separate, scoped details prompt, so Other plus Company website expressed the supplied answer and both values were read back. [Menu receipts](../../evidence/f17/first.jsonl), [picker code](../../src/act.mjs)

I read Scout commit `dabe0e9e17e9a39f444991688aaa2bd3d5e1b3f5` from a scratch git archive. Fc uses the nearby question for anonymous controls and tries ArrowDown on a focused combobox if the opener does not reveal options. The headless adapter can also retry an owned option through native input after checking the actual hit target. The regression test requires trusted input and verifies that a menu whose machine value matches the profile but whose displayed label differs stays unchanged. The Rippling probe supplied evidence for the label recovery. The live corpus did not require the trusted mouse fallback to get credit. [Scout archive instructions](../../../BRIEF-F14.md), [Rippling DOM probe](../../evidence/f17/rippling-probe.jsonl), [picker and guard tests](../../test/f17.test.mjs)

## Files

Cold Greenhouse and Personio held eight PDFs without a site receipt. I probed one of each on its third allowed load with résumé data alone. Both emitted input and change events and retained the 653-byte PDF. Vercel's input had a React change handler and kept showing Attach. NanoTemper kept showing Add file. Neither probe observed a write request during attachment. The exact client-state failure remains unknown. The receipts establish that the visible wrappers stayed unchanged and provide no evidence of a pending network upload for either case. [File probes](../../evidence/f17/file-probe.jsonl)

Fc checks surviving wrappers for new filename, progress, or selection-count evidence after it observes the exact file. A retained file receives `held`. A corresponding site receipt receives `site-shown` and counts for proof. Lever displayed the filename even when the fence blocked its résumé parser POST. Recruitee displayed the filename on both first visits, then only held the file on replay. Rippling's drop zone displayed Total 1 file selected for the synthetic PDF. The cover-letter input remained empty. [File proof code](../../extension/file-policy.js), [first file receipts](../../evidence/f17/first.jsonl), [replay file receipts](../../evidence/f17/second.jsonl)

## Verification and safety

The 20 first visits used 19 local Qwen calls. Opus verified the 19 forms with fast bindings. Its one correction proposed the supplied privacy consent on Vercel. The menu did not produce a matching option, so that correction added no proof. Replay made three local calls during repair. The follow-up Rippling run made one repair call and kept both authorization answers and the résumé receipt. The cloud queue and persisted prompt use labels, keys, and value types. The privacy test checks the queued prompt and the actual CLI stdin for the synthetic profile values. [Opus results](../../evidence/f17/verification.jsonl), [prompt regression](../../test/f11-safety.test.mjs)

The scored sample used six Greenhouse, six Lever, two Personio, one Pinpoint, two Recruitee, and three Rippling forms. Each scored URL used one document load for the first visit and one for replay. Three extra candidates failed before filling, including two Pinpoint redirects outside the reserved URL. Four diagnostic third loads and two visits on the follow-up account for the other reservations. Across all 49 audits, the fence recorded zero commit clicks, zero form submits, and zero released writes. The maximum was three loads on a URL. Each document and resource used the robots admission check. The model processes shut down after the runs. [Load ledger](../../evidence/f17/load-budget.jsonl), [robots receipts](../../evidence/f17/robots.jsonl), [failed candidates](../../evidence/f17/failures.jsonl)

All 89 tests passed with `node --test --test-concurrency=1 test/*.test.mjs`. Concurrent runs hit timing failures in the approval-slot and GraphQL teardown tests. Both passed on the serial run with their assertions unchanged. [Test log](../../evidence/f17/tests.log)

## Commits

- `beb1385` checks question meaning before filling forms.
- `Record reviewed dry-fill measurements` adds the report, answer keys, and receipts.
