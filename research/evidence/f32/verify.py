import hashlib
import json
import sys
from datetime import datetime
from pathlib import Path
from shutil import copyfile

number = int(sys.argv[1])
evidence = Path(__file__).resolve().parent / f"run-{number}"
windows_run = Path(f"/mnt/f/anorha-fc/runs/f32-learn-{number}")
tray = Path("/mnt/c/Users/Katie/.ponder/agent-runs")
entry = "https://www.facebook.com/marketplace/create/item"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def read_rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8-sig").splitlines()]


def one_row(rows, key, value):
    row, = [row for row in rows if row.get(key) == value]
    return row


def timestamp(value):
    return datetime.fromisoformat(value)


for name in ("timing.json", "service.log", "service.err", "cli.json", "cli.err", "learn-receipt.json"):
    path = windows_run / name
    if path.is_file():
        copyfile(path, evidence / name)

walk = read_rows(evidence / "walk.jsonl")
capture_start = one_row(walk, "event", "start")
url_check = one_row(walk, "event", "capture-start-url")
assert url_check["expected"] == url_check["observed"] == entry
assert url_check["matchesOwnedTab"] and url_check["matchesEntry"]
capture_ended = one_row(walk, "event", "session-ended")
assert capture_ended["commitClicks"] == capture_ended["writeRoutes"] == 0
assert one_row(walk, "event", "job-ended")["parked"] is True
assert one_row(walk, "route", "/browser/job/start")["status"] == 200
assert len([row for row in walk if row["event"] == "menu-control" and row["status"] == 200]) == 8
capture_trace = read_rows(tray / capture_start["runId"] / "trace.jsonl")
mapping = one_row(capture_trace, "route", "prove-mapping-entry")
assert mapping["target"] == entry
assert one_row(capture_trace, "route", "prove-form-open")["target"] == entry
assert not (tray / capture_start["runId"] / "founder-commit.json").exists()
(evidence / "mapping-entry.json").write_text(json.dumps(mapping, indent=2) + "\n")

timing = read_json(evidence / "timing.json")
assert timing["exitCode"] == 0, timing.get("failure", "CLI exited with an error")
assert timing["listening"]["type"] == "fc-learner-listening"
assert timing["ready"]["type"] == "fc-learner-ready"
assert timing["ready"]["elapsedMs"] >= timing["listening"]["elapsedMs"]
assert timing["ready"]["fcSha"] == timing["listening"]["fcSha"]
assert timing["serviceStopped"] is True
assert not timing["listenerAfterCleanup"] and timing["learnerProcessesAfterCleanup"] == 0
cli = read_json(evidence / "cli.json")
assert cli["ok"] is True and cli["result"]["status"] == "certified"
receipt_path = evidence / "learn-receipt.json"
receipt = read_json(receipt_path)
proof = receipt["prove"]
fc = proof["fc"]
assert receipt["status"] == "certified" and receipt["runId"] == cli["result"]["runId"]
assert proof["scriptAuthor"] == "fc" and fc["modelCalls"] == 0
assert proof["posts"] == 0 and proof["commit"] == "Next" and not proof["repairs"]
assert fc["offline"] == fc["live"] == "passed"
assert proof["dryRuns"]["count"] == proof["formOpens"]["count"] == 2
assert len(proof["certify"]) == len(fc["offlineItems"]) == 2
fields = {"title", "price", "description", "category", "condition", "sku", "photoPaths"}
items = {}
for item, live, offline in zip(("first", "second"), proof["certify"], fc["offlineItems"], strict=True):
    assert live["item"] == item and live["ok"] is True
    assert live["commits"] == offline["commitClicks"] == 0
    assert offline["matched"] == offline["fields"] == len(live["fields"]) == 7
    assert {row["field"] for row in live["fields"]} == fields
    assert all(row["matches"] is True for row in live["fields"])
    items[item] = {"matched": len(live["fields"]), "commits": live["commits"]}

cli_start = timestamp(timing["cliStartedAt"])
cli_end = timestamp(timing["cliFinishedAt"])
receipt_saved = timestamp(timing["receiptSavedAt"])
assert cli_start <= receipt_saved <= cli_end
assert timestamp(timing["serviceStartedAt"]) <= timestamp(timing["serviceReadyAt"]) <= cli_start

traces = []
for file in tray.glob("*/trace.jsonl"):
    if not cli_start.timestamp() <= file.stat().st_mtime <= cli_end.timestamp():
        continue
    rows = read_rows(file)
    if any(row["route"] == "prove-form-open" and row["target"] == entry for row in rows):
        traces.append((rows[0]["at"], file, rows))
traces.sort()
assert len(traces) == 2 and proof["activeRun"] == traces[-1][1].parent.name
for index, (_, file, rows) in enumerate(traces, 1):
    assert [row["route"] for row in rows] == ["prove-dry-run", "prove-form-open"]
    assert not (file.parent / "founder-commit.json").exists()
    copyfile(file, evidence / f"item-{index}-trace.jsonl")
digests = {}
for name in ("post.ts", "post.json"):
    first, second = [(trace[1].parent / "tasks" / name).read_bytes() for trace in traces]
    assert first == second
    (evidence / name).write_bytes(first)
    digests[name] = hashlib.sha256(first).hexdigest()

summary = {
    "run": number,
    "runId": receipt["runId"],
    "captureRunId": capture_start["runId"],
    "sessionIds": [trace[1].parent.name for trace in traces],
    "status": receipt["status"],
    "scriptAuthor": proof["scriptAuthor"],
    "modelCalls": fc["modelCalls"],
    "captureStartUrl": url_check["observed"],
    "captureStartUrlMatched": url_check["matchesEntry"],
    "trayNavigatedToEntry": mapping["params"]["navigated"],
    "captureMs": one_row(walk, "event", "end")["ms"],
    "captureCommitClicks": capture_ended["commitClicks"],
    "captureWriteRoutes": capture_ended["writeRoutes"],
    "serviceListeningMs": timing["listening"]["elapsedMs"],
    "serviceReadyMs": timing["ready"]["elapsedMs"],
    "serviceObservedReadyMs": timing["observedReadyMs"],
    "captureToReceiptSeconds": round((receipt_saved - timestamp(capture_start["at"])).total_seconds(), 3),
    "cliToReceiptSeconds": round((receipt_saved - cli_start).total_seconds(), 3),
    "receiptSavedAt": timing["receiptSavedAt"],
    "items": items,
    "replaySha256": hashlib.sha256((evidence / "replay.html").read_bytes()).hexdigest(),
    "taskSha256": digests,
}
(evidence / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
print(json.dumps(summary))
