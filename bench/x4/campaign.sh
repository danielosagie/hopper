#!/bin/bash
set -euo pipefail

action="$1"
shared="$(realpath "$2")"
chrome="$(realpath "$3")"
playwriter="$4"
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$root"
freeze="$shared/FROZEN"
pin="$shared/hopper-pin.json"
out="$shared/receipts"
plan="/home/daniel/CodeProjects/_campaign/hopper-bench-2026-11-28"
at_pin="$(node -p 'require("./bench/x4/protocol.json").hopperPin')"
cutoff="$(node -p 'require("./bench/x4/protocol.json").runCutoff')"
report="$root/REPORT-W3.md"
pinned_hopper="$shared/hopper-at-0130"

update_report() {
  node bench/x4/report.mjs --out "$out" --freeze "$freeze" --pin "$pin" --report "$report"
}

pin_master() {
  exec 8>"$shared/pin.lock"
  flock 8
  [[ ! -s "$pin" ]] || return 0
  local started_at observed_at sha source w1 w2 marker
  started_at="$(date -Is)"
  marker="$([[ -e "$plan/w-shared/W1-MERGED" ]] && echo yes || echo no)"
  w1="$(cat "$plan/w-shared/W1-MERGED" 2>/dev/null || true)"
  w2="$(cat "$plan/w-shared/W2-MERGED" 2>/dev/null || true)"
  source=origin/master
  if ! timeout 90 git fetch --no-tags origin refs/heads/master:refs/remotes/origin/master; then
    source='local master after remote fetch failed'
  fi
  if [[ "$source" == origin/master ]]; then
    sha="$(git rev-parse refs/remotes/origin/master)"
  else
    sha="$(git rev-parse refs/heads/master)"
  fi
  observed_at="$(date -Is)"
  node --input-type=module - "$pin.pending" "$sha" "$at_pin" "$started_at" "$observed_at" "$source" "$w1" "$w2" \
    "$marker" <<'NODE'
import { writeFileSync } from 'node:fs';
const [file, sha, requestedAt, startedAt, observedAt, source, w1, w2, marker] = process.argv.slice(2);
writeFileSync(file, JSON.stringify({ sha, source, requestedAt, startedAt, observedAt,
  w1MarkerAtPin: marker === 'yes', w1Marker: w1 || null, w2Marker: w2 || null }, null, 2) + '\n');
NODE
  mv "$pin.pending" "$pin"
}

prepare_pin() {
  local sha
  sha="$(node -p 'require(process.argv[1]).sha' "$pin")"
  if [[ ! -e "$pinned_hopper/.git" ]]; then
    git worktree add --detach "$pinned_hopper" "$sha"
  fi
  [[ "$(git -C "$pinned_hopper" rev-parse HEAD)" == "$sha" ]]
  if [[ ! -f "$pinned_hopper/node_modules/.x4-dependencies-ready" ]]; then
    if [[ -L "$pinned_hopper/node_modules" ]]; then unlink "$pinned_hopper/node_modules"; fi
    npm ci --prefix "$pinned_hopper" --prefer-offline --no-audit --no-fund
    touch "$pinned_hopper/node_modules/.x4-dependencies-ready"
  fi
}

run() {
  local family="$1" engine="$2" until="$3"
  shift 3
  node bench/x4/run.mjs --family "$family" --hopper "$engine" --out "$out" \
    --workers "${X4_WORKERS:-3}" --freeze "$freeze" --chrome "$chrome" --playwriter "$playwriter" --until "$until" "$@"
}

case "$action" in
  pin) pin_master ;;
  playwriter)
    exec 9>"$shared/browser.lock"
    flock 9
    run playwriter "$root" "$at_pin"
    update_report
    ;;
  after-pin)
    pin_master
    exec 9>"$shared/browser.lock"
    flock 9
    prepare_pin
    run hopper "$pinned_hopper" "$cutoff"
    update_report
    # The Hopper window belongs to Hopper first. Complete any remaining
    # Playwriter slots with the available time after Hopper finishes.
    if [[ $(date +%s) -lt $(date -d "$cutoff" +%s) ]]; then
      run playwriter "$root" "$cutoff"
    fi
    update_report
    ;;
  report) update_report ;;
  integrate)
    bash bench/x4/integrate.sh "$shared" "$chrome"
    update_report
    ;;
  *) echo 'Use pin, playwriter, after-pin, report or integrate.' >&2; exit 2 ;;
esac
