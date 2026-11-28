# Concepts

## Compiled view

`see` returns a text view and structured controls with IDs, labels, types, and choices. IDs identify controls in the current session. Refresh with `see({ sessionId })` and use the current view after a page change. Close a session when you finish.

## Intents

An intent names a control ID, a typed operation, and a value. `act` accepts `fill`, `choose`, `check`, `date`, and `upload`. Uploads take only named synthetic fixtures. Use `run` to follow links, fill multiple steps, and stop at a submit control.

## Proof and missing answers

Hopper rereads controls after acting. Results link to a dashboard trace, and extraction cites a DOM node and JSON Pointer for each value. Inspect `proof` and test `data.stop.verified` to check the boundary on a form run. A result can have `ok: true` and a partial or `needs` status.

The `needs` array records required values Hopper could not supply or prove. Review the original question and its choices before answering. Background tasks group questions when a local model is configured. Shared choices must appear in each variant. Saved answers are keyed by `profileId` or the supplied email. Employer-specific agreements stay scoped to their application.

## Skills, cache, and repair

The local SQLite cache stores verified field bindings, navigation edges, and extraction mappings. On replay Hopper checks the form fingerprint and rereads edited fields. If part of the page changes, Hopper tries to repair that section and verifies it before saving a new plan version. A failed repair leaves proof of the mismatch and retains the prior version.

A vision skill saves a URL, viewport, typed steps, and a check per step. Use `hopper vision URL --steps steps.json --learn skill.json` and replay with `hopper vision --replay skill.json`. On replay Hopper resolves anchors with DOM text or OCR, then asks the configured model if needed. Checks can verify text, an exact URL, or a pixel change. A failed click can retry only when the screenshot stayed the same.

```bash
node examples/canvas-action.mjs
node examples/map-leads.mjs
```

## Background tasks

Supply `sources` and `limit` to `run` to queue dry applications. Hopper discovers roles from job boards and permitted public feeds, ranks them against criteria, and saves progress in SQLite. It resumes interrupted tasks from its checkpoints. The dashboard shows each kept role, its proof, and unanswered questions. Tasks use a time budget of up to 45 minutes per pass and a 96-call model budget.

```bash
node examples/navigate-jobs.mjs
node examples/long-apply.mjs
```
