# Form Compiler F13

The dashboard shows the target URL, commit control, fields and full-page screenshot before it can approve and commit. The approver enters a separate credential from the local `approver-token` file. The service limits commits to its two registered loopback fixtures. [Approval documentation](../../README.md#fixture-approvals)

## Findings

I ran the eight new tests against the starting commit `d4939b9` and the implementation. All eight failed on the starting commit and passed with the fixes. [Regression tests](../../test/f13-approval.test.mjs)

| Finding | Fix | Regression test | Before | After |
| --- | --- | --- | --- | --- |
| Approval used the API token | Create a distinct mode `0600` approver file. Accept its credential on the approval route. Remove SDK approval and add the dashboard review form. | Approval requires a private credential distinct from API and pairing tokens. | The API token received HTTP 201. | The API and pairing tokens receive 403. The approver credential receives 201. The dashboard test checks that the credential stays out of browser storage and cookies. |
| The viewport screenshot and proposal hid fields | Capture the full document. Save the ordered field proof, including earlier steps and empty values. | Dashboard reviews all field values and the full page before it can commit. | The tall fixture image stopped at 720 pixels. The proposal returned the proof hash without its inputs. | The image is 1,216 pixels tall. The view shows the first-step title and description, price, and empty optional SKU. The test recomputes the proof hash from the proposal. |
| Commit rehashed the in-memory proof | Recompute both hashes from the saved document and proof. Compare the saved proposal with the digest held at dry run and pass its values to the browser. | Commit rejects changes to the persisted proof and document, including updated hashes. | A change to saved proof data with the original hash in place still allowed a write. | The service returns `page_changed` for saved proof or markup edits, including edits with updated hashes. The fixture receives zero writes. |
| Wall-clock expiry | Use monotonic deadlines in memory. The page checks a deadline against its own document-start clock. | Approval lifetime ignores wall-clock jumps and restart invalidates an active token. | Moving the server wall clock forward one hour expired a fresh approval. | The fresh approval commits after the forward jump. A backward jump leaves expiry intact. A restart invalidates a live token. |
| Public runs received proposals and tokens | Give a dry fill or goal the `commit_loopback_only` reason when it stops outside the registered fixtures. Refuse approval at that point. | Public dry fill and do return the commit refusal without a proposal or approval record. | A public run could return a proposal and get an approval for a commit the service would refuse. | Both dry routes return the reason and omit the proposal. Approval returns 403 and the history gains no approval event. |
| Pending approvals occupied browser slots | Reserve one approval slot in the three-session pool. Give the extension a fixture tab with independent network rules. Close the session on rejection or expiry. | Held and in-progress proposals reserve one slot, and rejection or expiry frees it. | Two proposals could occupy slots. The extension's held fixture occupied its only working tab. | A second proposal returns 429 `proposal_limit`. One Playwright fill and one extension fill both prove a value while the extension holds a proposal. Rejection and either timeout free the slot. |
| Page scripts could replace re-proof methods and getters | Bind native DOM getters, collection access, array operations and the form-data iterator at document start. | Document-start fixture re-proof uses captured methods and element getters. | Replacing array methods and native getters made commit return `commit_blocked`. | After the same replacements, the browser records one guarded click and submit. The fixture receives the proven payload once. |
| Submit path variants reached normal routing | Normalize the API prefix and path before routing. | Submit route variants are forbidden before host, auth and body checks. | With an invalid Host header, `/v1/submit` returned 403 and the three variants returned 400. | All four paths return 403 `submit_disabled`, even with an invalid Host, bearer credential and JSON body. |

The dashboard relies on keeping the approver file outside the agent's access. A process running as the same OS user can read the file. [Threat model](../../THREAT-MODEL.md#approval-fixtures)

## Dashboard review

![Dashboard approval view for the synthetic listing, with asked and on-page values, the fixture screenshot, and approval controls](../../evidence/f13/dashboard-approval.png)

## Verification

- `npm test` passed all 83 tests.
- `node --test test/f12-approval.test.mjs test/f13-approval.test.mjs` passed all 12 tests. Playwright and the Chrome extension each committed a synthetic listing and application. Each dry run released zero writes. Each approved commit sent one POST with the expected fields and received HTTP 204. The second call with the same token returned `approval_used`. [End-to-end tests](../../test/f12-approval.test.mjs)
- `./cli/fc.mjs demo --port 0` completed all four offline steps. Extraction took 619.36 ms with one local model call. Navigation took 102.97 ms, the two-step fill took 310.57 ms, and cache replay took 281.89 ms. Those three steps used zero model calls. The model process stopped when the demo exited.

## Commits

- `e9fb8fa` Require a separate credential for fixture approvals
- `Record the fixture approval review and test results` adds this report and screenshot.
