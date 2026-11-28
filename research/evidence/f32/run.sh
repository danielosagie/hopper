#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
number=$1
dest="evidence/f32/run-$number"
win="/mnt/f/anorha-fc/runs/f32-capture-$number"
install -d -m 700 "$dest"
mkdir "$win"
capture_exit=0
env -u NODE_OPTIONS -u NODE_PATH /mnt/f/anorha-fc/node-v22.23.5-win-x64/node.exe \
  'F:\anorha-fc\capture-f29.mjs' "F:\anorha-fc\runs\f32-capture-$number" \
  >"$win/driver.log" 2>"$win/driver.err" || capture_exit=$?
for name in walk.jsonl bundle.json driver.log driver.err; do
  if [[ -f "$win/$name" ]]; then cp "$win/$name" "$dest/$name"; fi
done
printf '%s\n' "$capture_exit" > "$dest/capture.status"
test "$capture_exit" = 0
jq -es '
  ([.[] | select(.event == "capture-start-url")] | length == 1 and all(.matchesOwnedTab and .matchesEntry)) and
  ([.[] | select(.route == "/browser/job/start")] | length == 1 and all(.status == 200)) and
  ([.[] | select(.event == "menu-control")] | length == 8 and all(.status == 200)) and
  ([.[] | select(.event == "session-ended")] | length == 1 and all(.commitClicks == 0 and .writeRoutes == 0)) and
  ([.[] | select(.event == "job-ended")] | length == 1 and all(.parked == true and .status == 200))
' "$dest/walk.jsonl" >/dev/null
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON evidence/f23/render-replay.mts "$dest" "$dest/replay.html"
cp "$dest/replay.html" "$win/replay.html"
jq -n '{facebook_marketplace:{entryUrl:"https://www.facebook.com/marketplace/create/item",html:"replay.html"}}' > "$win/fixtures.json"
learn_exit=0
/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoLogo -NoProfile -NonInteractive \
  -ExecutionPolicy Bypass -File 'F:\anorha-fc\learn-f32.ps1' "$number" || learn_exit=$?
printf '%s\n' "$learn_exit" > "$dest/learn.status"
python3 evidence/f32/verify.py "$number"
