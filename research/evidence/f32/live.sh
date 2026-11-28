#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
ps=/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe
base=/mnt/f/anorha-fc/runs/f32
area='F:\anorha-fc\runs\f32'
invoke() { "$ps" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$@"; }
invoke 'F:\anorha-fc\f29-status.ps1' > evidence/f32/tray-status.json
jq -e '.tray.commit == "a506764f66d268c7bf5d04b251020243d86ee488"' evidence/f32/tray-status.json >/dev/null
invoke "$area\cleanup.ps1" > evidence/f32/before-live.json
invoke "$area\live-load.ps1" > evidence/f32/live-load.jsonl 2>evidence/f32/live-load.err &
load=$!
stop_load() {
  touch "$base/live-load.stop"
  wait "$load"
  rm -f "$base/live-load.stop"
}
trap stop_load EXIT
for ((i=0; i<150; i++)); do
  if grep -q '"loadStarted":true' evidence/f32/live-load.jsonl; then break; fi
  kill -0 "$load"
  sleep .2
done
grep -q '"loadStarted":true' evidence/f32/live-load.jsonl
rc=0
bash evidence/f32/run.sh 1 || rc=1
stop_load
trap - EXIT
bash evidence/f32/run.sh 2 || rc=1
bash evidence/f32/run.sh 3 || rc=1
invoke "$area\cleanup.ps1" > evidence/f32/cleanup.json
exit "$rc"
