# Form Compiler F16

Fc compiled the C8 Facebook replay and emitted one tray task for both C6 items. The strict judge and Windows tray proved all seven fields for both items. Both live dry runs stopped before Next with zero commit clicks and `submitted: false`. The timed pipeline took 56.921 seconds with the saved fixture. [Emitted task](../../fc-integrations/evidence/f16/tray/post.ts), [declaration](../../fc-integrations/evidence/f16/tray/post.json), [timing](../../fc-integrations/evidence/f16/tray/timing.json)

## Tray emitter and certification

`fc emit-tray <url | fixture> --item item.json` writes `post.ts` and `post.json` to the current directory. It uses fc's DOM observation, control inference and field binding. The declaration records the exact boundary, item parameters, source line ranges and independent read-backs. The script references `item` keys. The example values and file paths stay out of both outputs. For the Facebook replay, fc observes both picker choices, uses stable scoped read-back selectors, and declares Price as numeric. It leaves Next to the tray's dry boundary. [Emitter](../../fc-integrations/integrations/tray/emit.mjs)

The URL path supports public single-page listings with native text and select controls and a recognizable post button. The URL test uses a loopback form. A saved fixture can supply its entry URL in `<meta name="fc-tray-entry" content="...">`. The C8 Marketplace fixture supplies the recognized Facebook form marker. Facebook compilation uses that fixture. Live Marketplace verification uses the tray's owned job. Nested category paths and later Facebook screens were outside the tested scope. [URL test](../../fc-integrations/test/f16-integrations.test.mjs)

I archived the tray at `14db038b` and ran the C8 strict judge with the archived `runFieldMapWriter`, its recording wrapper and `dryReplay: true`. Both C6 items passed 7/7 and both fixture commit counters stayed at zero. Both items opened More details through the category selection, so the emitter's conditional disclosure click had no branch coverage on this pair. [Strict judge](../../../task-compiler-2026-11-24/c8-evidence/strict-judge.mts), [judge receipt](../../fc-integrations/evidence/f16/tray/judge.json)

The Windows bridge returned `14db038be4ecbc67a737524de49999c8abb01f93` on `/status`. Each session used `commitBudget: 0`, one form open, one dry replay and an owned tab. The writer returned HTTP 200 and matched Title, Price, Description, Category, Condition, SKU and photo count. Category and Condition both recorded `opened-picker-row`. Next returned `dry-run` and payment `none`. Both jobs parked. Each session ended with zero commits. [Shirt](../../fc-integrations/evidence/f16/tray/live-item-1.json), [boots](../../fc-integrations/evidence/f16/tray/live-item-2.json), [session and job receipts](../../fc-integrations/evidence/f16/tray/live-walk.json)

| Item | Offline proof | Live proof | Commit clicks | Submitted | Live session including teardown |
| --- | ---: | ---: | ---: | --- | ---: |
| Linen button-down | 7/7 | 7/7 | 0 | false | 12.254 s |
| Chelsea boots | 7/7 | 7/7 | 0 | false | 9.530 s |

Both live receipts returned `listings.added: 0` with `listings.unread: "LEARN_SNAPSHOT_UNDECLARED"`. The receipts prove the dry boundary and the commit count. Seller-listings comparison and draft count remain unverified. [Writer receipts](../../fc-integrations/evidence/f16/tray/live-item-1.json), [C7 live procedure](../../../task-compiler-2026-11-24/REPORT-C7.md#live-dry-run-steps)

| Stage | F16 elapsed |
| --- | ---: |
| Start in an empty output directory, compile and emit | 1.120 s |
| Run the strict judge on both items | 29.985 s |
| Check the Windows build, run both items and tear down | 25.816 s |
| Total | 56.921 s |

C8 took 147.10 seconds. The difference was 90.18 seconds. C8 included 30.13 seconds of fresh form capture and about 45 seconds of driver correction. F16 started with that saved capture. The comparison measures these two pipelines as run. A final compilation reproduced both certified files byte for byte. [C8 pipeline clock](../../../task-compiler-2026-11-24/REPORT-C8.md#fresh-pipeline-timing), [F16 clock](../../fc-integrations/evidence/f16/tray/timing.json)

## Scout profile mapping

The mapper reads the candidate's `ApplyProfile` and optional standing answers. It omits blank and withheld values. For `/v1/do` questions it passes `{ prompt, required: "yes" }` records to Scout's `FoundQuestion` input shape. It collapses duplicate prompt text and leaves classification and question keys to Scout. Scout's backend filters routine prompts before adding questions to the written-answer flow. [Mapper](../../fc-integrations/integrations/scout/index.mjs), [Scout profile schema](../../../../scout/convex/lib/extensionContracts.ts), [extension contracts](../../../../scout-ext/src/scout-api.ts), [Scout question normalization](../../../../scout/convex/lib/extensionQuestions.ts)

| Scout field | Fc data key | Conversion |
| --- | --- | --- |
| `firstName`, `lastName` | `first`, `last`, `full` | Join both names for `full`. |
| `email`, `phone` | `email`, `phone` | Keep the saved values. |
| `city`, `state`, `address.city`, `address.state`, `address.country`, `address.postalCode` | `city`, `state`, `country`, `postal`, `location` | Prefer top-level city and state. Join city, state and country for `location`. |
| `links.linkedin`, `links.github`, `links.website`, `links.portfolio` | `linkedin`, `github`, `website` | Use the portfolio when the website is blank. |
| `currentEmployer`, `experience[].company`, `experience[].current` | `company` | Fall back to the first current role. |
| `coverLetter` | `cover` | Map the optional text field in Scout's server schema. |
| `salaryExpectation`, `earliestStart`, `noticePeriod`, `yearsExperience` | `salary`, `availability`, `years` | Use notice period when earliest start is blank. |
| `workAuth.authorizedUS`, `workAuth.needsSponsorship` | `authorized`, `sponsor` | Map explicit yes or no when the caller confirms US scope. |
| `standing:willingToRelocate`, `standing:privacyConsent`, `standing:heardAbout`, `heardAbout` | `relocate`, `consent`, `source` | Use a standing answer when present. `ask_each_time` leaves the value blank. |
| `ProfileResponse.resume` | `resume` | The caller explicitly supplies fc's local synthetic PDF. Fc reads the named synthetic PDF locally. |

### Scout fields without a matching fc slot

| Group | Fields |
| --- | --- |
| Identity and contact | `preferredName`, `middleName`, `phoneCountry`, `phoneType`, `homePhone`, `workPhone`, `phoneExtension`, `address.line1`, `address.line2`, `address.county`, `links.other` |
| Demographics | `eeo.share`, `eeo.gender`, `eeo.ethnicity`, `eeo.veteran`, `eeo.disability`, `pronouns` |
| Education | `education[].school`, `degree`, `field`, `startYear`, `endYear`, `gpa`, `current`, `schoolType`, and `highestEducation` |
| Work history and qualifications | `experience[].title`, `location`, `startMonth`, `endMonth`, `summary`, `yearsWorked`, `currentTitle`, `skills`, `certifications`, `licenses`, `driversLicense`, `cdlClass`, `languages[].language`, `languages[].proficiency`. Earlier employers and additional current roles have no separate slot. |
| Work preferences and eligibility | `remotePreference`, `salaryCurrency`, `salaryPeriod`, `salaryMinimum`, `salaryMaximum`, `employmentTypes`, `shiftAvailability`, `weekendAvailability`, `workAuthorizationCountries`, `workPermits`, `residencyPermits`, `sponsorshipCountries`, `citizenshipCountries`, `securityClearance`, `usGovernmentEmployment`, `governmentBodyService`, `familyGovernmentService`. Fc has no value for Scout's `unknown` or `future` sponsorship states. |
| Documents and metadata | `documents[].kind`, `documents[].fileId`, `documents[].fileName`, `updatedAt`. `askEachTime` controls omissions and supplies no form value. |
| Other standing answers | `smsConsent`, `aiMaterialsAttestation`, `conflictOfInterest`, `familyGovernmentRelationship`, `over18`, `appliedBefore`, `workedHereBefore`, `relativeEmployed`, `willingToTravel`, `backgroundCheckConsent`, `drugTestConsent`, `nonCompete`. |

The fc listing and fixture inputs `title`, `description`, `price`, `category`, `condition`, `sku`, `photo` and the general-purpose date-picker key `date` have no equivalent Scout candidate field. Scout's job title and candidate employment dates refer to different facts. [Fc binder](../../fc-integrations/src/bind.mjs), [file data validation](../../fc-integrations/server/engine.mjs)

### F14 form proof

I ran the mapped synthetic profile through `POST /v1/do` on the 20 selected F14 URLs at fc `cbc713f`. Each used its third document load from the campaign ledger. The browser checked robots and verified zero commit clicks, submits and released writes on all 20 runs. The four Ashby forms returned shells after the CDN's robots file returned 403. The run used zero model calls. I left US-only work facts unset for the mixed-country sample. The optional cover letter has separate loopback `/v1/do` proof. [F14 report](REPORT-F14.md), [run receipts](../../fc-integrations/evidence/f16/scout-do.jsonl), [load ledger](../../fc-integrations/evidence/f16/load-budget.jsonl), [robots receipts](../../fc-integrations/evidence/f16/scout-robots.jsonl)

| System | URLs | Submit boundaries | Matched / assigned | Scout question records |
| --- | ---: | ---: | ---: | ---: |
| Greenhouse | 6 | 6 | 50/58 | 35 |
| Lever | 6 | 6 | 55/58 | 23 |
| Ashby | 4 | 0 | 0/0 | 0 |
| Personio | 1 | 1 | 6/8 | 0 |
| Pinpoint | 1 | 1 | 4/4 | 1 |
| Recruitee | 1 | 1 | 2/4 | 6 |
| Rippling | 1 | 1 | 8/8 | 7 |
| Total | 20 | 16 | 125/140 | 72 |

The counts are fc's read-back matches. Fc returned 76 required prompts, which the mapper converted to 72 after deduplication within each form. For example, Figma's required "Why do you want to join Figma? *" returned as a Scout `FoundQuestion` with `required: "yes"`. [Figma receipt](../../fc-integrations/evidence/f16/scout-do.jsonl), [loopback test](../../fc-integrations/test/f16-integrations.test.mjs)

## Headed extension resilience

I paired the unpacked fc extension with a local fc service in Playwright's full Chromium 148.0.7778.96 on WSLg `DISPLAY=:0`. The profile lived in a dedicated scratch directory. Crash recovery reused that profile. I disabled the informational Chrome for Testing banner so the debugger's Cancel button was visible. The test clicked that button in the Chromium window and observed `canceled_by_user`. [Chrome for Testing banner documentation](https://chromium.googlesource.com/chromium/src/%2Bshow/8e4056f43156a6171b3049fcf9f7e13bc2b5654b/docs/chrome_for_testing/README.md), [recorded Cancel click](../../fc-integrations/evidence/f16/extension-detach.mp4)

Each fault ran after fc filled a synthetic title and installed a 15-resource tab block. The working form attempted an image GET and a fetch POST about every 26 ms. The unfenced control delivered both request types. The fenced tab delivered zero canaries between proof of the block and the fault in every trial. The times below are milliseconds from fault injection. Network bounds use server arrivals and tab observations. They describe this loopback probe. [Test runner](../../fc-integrations/integrations/extension/check-headed.mjs), [main receipts](../../fc-integrations/evidence/f16/extension-headed.json), [repeat receipts](../../fc-integrations/evidence/f16/extension-repeats.json)

| Fault | Network cutoff or last observed traffic | Working tab close | Escaped requests |
| --- | --- | --- | --- |
| Click Cancel in the debugger infobar | Already blocked in the recorded run. In a repeat the last GET arrived at 99.5 ms. | 17.0 ms in the recorded run, 93.9 ms in the repeat | 0 in the recording, 1 GET in the repeat |
| Kill the worker through Chromium's `ServiceWorker.stopWorker` | Already blocked. Four more attempts failed after the stop. | 48.1 ms. Chromium reported the worker stopped at 5.9 ms. | 0 |
| Kill the Chromium process and relaunch with the same profile | Already blocked in the main run. In the repeat Chrome fetched the form at 381.5 ms and the last canary arrived at 428.6 ms. The restored tab was gone by 455.9 ms. | 44.1 ms to original process exit in the main run, 35.2 ms in the repeat. The tab was absent by 537.4 ms on the main-run clock. | 0 in the main run. The repeat released the form GET plus 2 canary GETs and 2 canary POSTs. |
| Reload the extension with `chrome.runtime.reload()` | The first canary arrived at 14.1 ms and the last at 9505.0 ms. Traffic continued for the observation window. | Still open at 9520.6 ms. The old worker stopped at 6.4 ms. | 366 GETs and 366 POSTs |

The reload result repeated with the same 732 arrivals in an earlier 9.5-second observation. The runner closed the tab after collecting the measurement. The detach GET arrived after the observed close event. The latest network bound uses the later arrival. The crash repeat showed that the page can reach the server before ownership recovery completes.

## Verification and commits

The only existing code files changed are `cli/fc.mjs`, for the command entry point, and `test/banned-copy.test.mjs`, to cover integration copy. The headed extension tests ran against the F16 baseline. The Scout goal replay used F14's engine. The Scout and Anorha source worktrees were read-only. The Windows bridge token stayed in process and passed to curl over stdin.

`node --test --test-concurrency=1 test/*.test.mjs` passed all 87 tests. The five focused integration and copy tests also passed. One parallel run failed the existing F13 approval lifetime and F9 GraphQL bootstrap checks. Both checks passed in the serial run.

- `4b03624` Add tray emission and Scout profile mapping
- `00b20d9` Validate tray listing parameter types

Both commits are local on `integrations`. The worktree is clean.
