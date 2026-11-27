#!/usr/bin/env bash
set -eu
scratch=$(realpath "${1:?Pass a scratch directory containing the archived Scout source}")
here=$(cd "$(dirname "$0")" && pwd)
cp "$here/content.ts" "$scratch/f14-content.ts"
cp "$here/worker.ts" "$scratch/f14-worker.ts"
"${ESBUILD:-esbuild}" "$scratch/f14-content.ts" --bundle --format=iife --outfile="$scratch/f14-content.js"
"${ESBUILD:-esbuild}" "$scratch/f14-worker.ts" --bundle --platform=node --format=esm --outfile="$scratch/f14-worker.mjs"
