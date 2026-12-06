#!/bin/bash
set -euo pipefail
runtime="$1"
kind="$2"
directory="$3"
chrome="$4"
hopper="$5"
playwriter="$6"
dist="$7"
source="$8"

bind_read_only() {
  mount --bind "$1" "$2"
  mount -o remount,bind,ro "$2"
}
mount --make-rprivate /
ip link set lo up
mkdir -p "$runtime"/{chrome,hopper/node_modules,playwriter,output,dist,home,empty,volatile,bench/agents,node_modules}
mount -t tmpfs -o size=512m,nodev,nosuid tmpfs "$runtime/volatile"
bind_read_only "$(dirname "$chrome")" "$runtime/chrome"
bind_read_only "$dist" "$runtime/dist"
bind_read_only "$source/../agents" "$runtime/bench/agents"
bind_read_only "$(realpath "$source/../../node_modules")" "$runtime/node_modules"
mount --bind "$directory" "$runtime/output"
if [[ "$kind" == hopper ]]; then
  for component in server cli src sdk extension dashboard examples integrations hosted; do
    mkdir "$runtime/hopper/$component"
    bind_read_only "$hopper/$component" "$runtime/hopper/$component"
  done
  mkdir "$runtime/hopper/fixtures"
  cp -a --reflink=auto "$hopper/fixtures/." "$runtime/hopper/fixtures/"
  cp "$dist/proof.txt" "$runtime/hopper/fixtures/proof.txt"
  bind_read_only "$runtime/hopper/fixtures" "$runtime/hopper/fixtures"
  cp "$hopper/package.json" "$runtime/hopper/package.json"
  bind_read_only "$(realpath "$hopper/node_modules")" "$runtime/hopper/node_modules"
else
  bind_read_only "$(realpath "$(dirname "$playwriter")")" "$runtime/playwriter"
fi
touch "$runtime/proof.txt"
bind_read_only "$dist/proof.txt" "$runtime/proof.txt"
mount --rbind "$runtime" /tmp
mount --bind /tmp/empty /home/daniel
mount --bind /tmp/empty /mnt
if [[ -d /dev/shm ]]; then mount --bind /tmp/empty /dev/shm; fi
if [[ -d /run/user ]]; then mount --bind /tmp/empty /run/user; fi
test ! -e /home/daniel/CodeProjects
cd /tmp
export TMPDIR=/tmp/volatile
exec setpriv --bounding-set=-all --no-new-privs node /tmp/bench/x4/browser.mjs "$kind" /tmp/sock /tmp/output \
  "/tmp/chrome/$(basename "$chrome")" /tmp/hopper "/tmp/playwriter/$(basename "$playwriter")" /tmp/dist /tmp/bench/x4/playwriter-helper.json
