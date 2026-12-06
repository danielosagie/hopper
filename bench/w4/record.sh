#!/usr/bin/env bash
set -euo pipefail

if test -w /tmp/.X11-unix; then
  exec "$@"
fi

# WSLg mounts this path read-only. Give the recorder and its children a private X11 socket directory.
hopper_x11_dir=$(mktemp -d /tmp/hopper-w4-display.XXXXXXXX)
trap 'rmdir "$hopper_x11_dir"' EXIT
chmod 1777 "$hopper_x11_dir"
unshare -Urm sh -c 'mount --bind "$1" /tmp/.X11-unix && shift && exec "$@"' sh "$hopper_x11_dir" "$@"
