# Held-out check review

Every published score uses the checks from `9c83223ed999db0f61328e02f350b0ae52748c12`.

| Check | What it accepts | Scored evidence |
| --- | --- | --- |
| JSON answer format | The parser takes the span between the first and last braces. It accepts prose or Markdown fences around a correct object, even though the task asks for only JSON. | Hopper had 4 wrapped replies accepted, Playwriter had 11, and Playwright MCP had 4. |
| `forms-invoice` | An extra blank third line passes. The instructions say to click Add line once. Appending a recorded state with empty third-line fields to a passing audit still returns success. | All nine scored receipts showed exactly two lines. |
| `ms-voucher` | Applying the wrong voucher and editing the input afterward can pass. The fixture keeps the `applied` step while the input changes. Replacing the promo value through the first apply event in a passing audit still returns success. | All six comparator receipts showed the correct value at the first apply event. Hopper's three receipts had no page visit. |

The wrapped replies came from `extract-catalog`, `extract-changelog`, `nav-public-shop`, `canvas-bars`, `canvas-shapes`, `ms-itinerary` and `ms-compare`.

The `canvas-bars` check grades the answer and a page visit. In Playwriter repeats 2 and 3, the agent replaced canvas drawing methods with wrappers and read the arguments when the page reloaded. The benchmark prompt permits visual inspection and normal UI actions. Both trials passed the frozen check. The browser audit records the script calls in the scratch receipts. [Scored trials](scored/trials.jsonl)
