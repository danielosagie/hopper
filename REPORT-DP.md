# Depop attach lane

December 6, 2026. Two consecutive runs opened fresh sell tabs in Daniel's signed-in Windows Chrome. Each verified seven of eight requested fields. The fence blocked two size data requests and Depop displayed no item-size control. The live completion and merge criteria are unmet. The attach fence stayed on.

| Field | Run 1 | Run 2 |
| --- | --- | --- |
| Photo | JPEG selected, 17,882 bytes | JPEG selected, 17,882 bytes |
| Description | Hopper practice listing. Blue jeans. | Hopper practice listing. Blue jeans. |
| Category | Men > Jeans | Men > Jeans |
| Brand | Levi's | Levi's |
| Size | Unavailable | Unavailable |
| Condition | Used - Good | Used - Good |
| Color | Blue | Blue |
| Item price | 40 | 40 |

Hopper selected Jeans under the **Men > Bottoms** search group. Depop displays the shortened breadcrumb **Men > Jeans**. The photo proof records the exact filename and byte count during the browser's input and change events. Depop showed **Upload failed** and cleared the file input after the fence blocked the pictures POST.

The audit recorded blocked GETs to `/presentation/api/v1/search/filters/size/` and `/presentation/api/v1/attributes/categories/size-mapping/`. The item-size control stayed absent. The unrelated Package size control was left alone.

| Run | Attach through read-back | Hopper calls through read-back | Total API calls | Chrome window handle |
| --- | ---: | ---: | ---: | ---: |
| [1](dp-runs/live-1.json) | 13.812 s | 4 | 6 | 62851794 |
| [2](dp-runs/live-2.json) | 11.044 s | 4 | 6 | 5900196 |

Each run used one snapshot and three execute calls. Total calls include reading the audit and closing the Hopper session. Both audits show zero released writes, zero submits, and zero blocked commit clicks. The programs made zero clicks on Continue, Post, List, Publish, or Save draft. The Run 2 tab remains open and detached in Chrome window `5900196`.

## Changes and tests

The base already had fixes for reading the exact attached draft URL, running execute on that lease, ignoring unrelated wrapper text in the commit check, and transferring approved files to Windows Chrome as bytes. I verified those paths in the attachment rehearsal and on Depop. The lane adds grouped category matching, visible selection-chip read-back, and event-time file proof for inputs the page clears. Hopper uses the same proof for typed intents and execute.

The offline listing fixture covers ambiguous category results, a shortened selected breadcrumb, a literal full category label, a brand typeahead, dependent W32 sizing, and a color chip. The attachment regression includes a photo dropzone that clears its input after a blocked upload. [File reset proof](dp-runs/file-selection-reset.json)

The scratch attachment rehearsal passed before the upload-reset case was added. Later full rehearsal attempts timed out during Chromium startup or pairing. The focused file reset check and an isolated Chromium dropzone both passed. The dropzone selected the exact JPEG, blocked the pictures POST, and cleared the input. Both live runs confirmed the same reset behavior. [Chromium dropzone proof](dp-runs/file-selection-reset-chromium.json) The live receipts precede the fallback for full category labels and the dry-file proof parity fix. The focused listing and adapter tests pass with both follow-ups.

Depop's help describes dependent listing attributes and a downloadable CSV template in Bulk Listing. [Listing on web](https://depophelp.zendesk.com/hc/en-gb/articles/8608273715217-Listing-on-web) · [How to list an item](https://depophelp.zendesk.com/hc/en-gb/articles/360032716413-How-to-list-an-item)

The brief named `docs/USAGE.md` and `THREAT-MODEL.md`. Those paths were absent in this checkout. I read the usage guide in `docs/quickstart.md` and the threat model in `docs/safety.md`.

## Serial suite

`node --test --test-concurrency=1 test/*.test.mjs` finished on `4fa12ff` with 185 passes, five failures, and two cancellations. Among the failures were service errors, test timeouts, and a managed program upload that lost its prior file-input proof. The follow-up restores that managed program proof. An isolated program verified the retained native file with zero released writes. [Managed program proof](dp-runs/managed-program-file-proof.json) The listing fixture passed on the follow-up. The broader retry again timed out in the adapter test and stopped the execute scenario on a hover assertion before reaching its file selection.

The full-suite result and the missing live Size control keep the lane below its merge criteria.
