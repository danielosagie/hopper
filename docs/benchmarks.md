# Benchmarks

These are measurements from the recorded lane runs. Each report names the browser, sample, timing boundary, and exceptions.

| Measurement | Result | Source |
| --- | --- | --- |
| First offline MCP read with Chromium installed | Median 951 ms across five cold processes | [H1 startup](../research/REPORT-H1.md#installation-and-startup) |
| Offline session open | Median 28.48 ms across eight sessions | [F18 system table](../research/REPORT-F18.md#final-system-table) |
| Warm extraction | Median 63.33 ms across five cached mappings with zero model calls | [F18 system table](../research/REPORT-F18.md#final-system-table) |
| Extraction proof | 61 of 61 expected values across 15 observations | [F8 results](../research/REPORT-F8.md) |
| Matched public forms | Headless and hosted proved 47 of 50 fields each. The extension proved 42 of 50. | [F18 adapter matrix](../research/REPORT-F18.md#adapter-matrix) |
| Dry write audit | Zero commit clicks, submits, and released writes across 35 F18 runs | [F18 system table](../research/REPORT-F18.md#final-system-table) |
| Screenshot grounding | ShowUI hit 13 of 20 targets at a median 0.53 seconds | [F33 grounding](../research/REPORT-F33.md#grounding) |
| Attach faults | Zero probes before each fault. Reloading the signed-in page after extension reload allowed both probe methods. | [H3 attach faults](../research/REPORT-H3.md#attach-faults) |

[Research index](../research/README.md)
