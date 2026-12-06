#!/bin/bash
set -euo pipefail

shared="$(realpath "$1")"
chrome="$(realpath "$2")"
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$root"
exec 9>"$shared/browser.lock"
flock 9
freeze="$(cat "$shared/FROZEN")"
status="$shared/setup/integration.json"
record() {
  node --input-type=module - "$status" "$1" "$freeze" "${2:-}" <<'NODE'
import { renameSync, writeFileSync } from 'node:fs';
const [path, status, freeze, candidate] = process.argv.slice(2);
writeFileSync(path + '.pending', JSON.stringify({ status, freeze, candidate: candidate || null,
  recordedAt: new Date().toISOString() }, null, 2) + '\n');
renameSync(path + '.pending', path);
NODE
}
if ! node -e 'const run = require(process.argv[1]); process.exit(Number(run.coldTotal !== run.plannedTotal || run.driftTotal !== run.plannedTotal))' \
    "$shared/coverage.json"; then
  record 'coverage incomplete'
  exit 0
fi

git fetch --no-tags origin refs/heads/master:refs/remotes/origin/master
master="$(git rev-parse refs/remotes/origin/master)"
if git merge-base --is-ancestor "$freeze" "$master"; then
  record 'already integrated' "$master"
  exit 0
fi
candidate="$(mktemp -d "$shared/integration.XXXXXX")"
git worktree add --detach "$candidate" "$freeze"
git -C "$candidate" rebase --onto "$master" "$(git merge-base "$master" "$freeze")"
if cmp -s package-lock.json "$candidate/package-lock.json"; then
  ln -s "$(realpath node_modules)" "$candidate/node_modules"
else
  npm ci --prefix "$candidate" --prefer-offline --no-audit --no-fund
fi
revision="$(git -C "$candidate" rev-parse HEAD)"
if [[ "$revision" == "$master" ]]; then
  record 'already integrated' "$master"
  exit 0
fi
record 'verifying serial suite' "$revision"
cd "$candidate"
if ! HOPPER_CHROMIUM="$chrome" unshare -Urn sh -c '
  set -e
  ip link set lo up
  node --test --test-concurrency=1 test/*.test.mjs
  node --test --test-concurrency=1 test/docs.integration.mjs
' > "$shared/setup/integration-serial.log" 2>&1; then
  record 'serial suite failed' "$revision"
  exit 0
fi
git push origin HEAD:refs/heads/master
record 'pushed to master' "$revision"
