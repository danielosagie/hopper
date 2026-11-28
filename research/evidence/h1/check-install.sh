set -eu
scratch="$1/scratch"
cd "$scratch"
export XDG_CACHE_HOME="$scratch/cache" XDG_STATE_HOME="$scratch/state" TMPDIR="$scratch/temp"
export PATH="$scratch/prefix/bin:$PATH"
mkdir -p "$TMPDIR"
id
node --version
test ! -e "$XDG_CACHE_HOME"
test ! -e "$XDG_STATE_HOME"
node "$1/npm/bin/npm-cli.js" install -g --prefix "$scratch/prefix" --cache "$scratch/npm-cache" "$1/hopper-0.1.0.tgz" --no-audit --no-fund --fetch-retries=1
test ! -e "$XDG_CACHE_HOME"
echo 'Playwright cache empty before first Hopper start'
start=$(date +%s%3N)
hopper serve --offline --port 0 > "$scratch/serve.log" 2>&1 &
server_pid=$!
trap 'kill -TERM "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; cat "$scratch/serve.log"' EXIT
for ((attempt=0; attempt<400; attempt++)); do
  endpoint=$(sed -n 's/^Hopper is listening at //p' "$scratch/serve.log")
  [ -z "$endpoint" ] || break
  kill -0 "$server_pid" 2>/dev/null || exit 1
  sleep 0.25
done
test -n "$endpoint"
HOPPER_URL="$endpoint" hopper see https://fixture.invalid/item/100 > "$scratch/first-see.json"
echo "First startup including Chromium download to first see: $(($(date +%s%3N)-start)) ms"
node --input-type=module - "$endpoint" "$scratch/first-see.json" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const view = JSON.parse(readFileSync(process.argv[3]));
assert.equal(view.ok, true);
assert.equal(view.data.price, '$45.00');
assert.equal(view.proof[0].safetyVerified, true);
const token = readFileSync(process.env.XDG_STATE_HOME + '/hopper/token', 'utf8').trim();
const response = await fetch(process.argv[2] + '/v1/health', { headers: { Authorization: 'Bearer ' + token } });
const health = await response.json();
assert.equal(health.model.status, 'disabled');
console.log(JSON.stringify({ price: view.data.price, browserVerified: view.proof[0].safetyVerified, model: health.model }));
JS
find "$XDG_CACHE_HOME/ms-playwright" -maxdepth 1 -type d -printf '%f\n'
hopper demo --port 0
