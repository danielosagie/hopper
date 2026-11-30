#!/usr/bin/env bash
set -euo pipefail
export XDG_RUNTIME_DIR=/run/desktop
export HOPPER_DESKTOP_SOCKET="$XDG_RUNTIME_DIR/observer.sock"
Xvfb "$DISPLAY" -screen 0 1280x800x24 -nolisten tcp &
xvfb=$!
deadline=$((SECONDS + 180))
until xdpyinfo >/dev/null 2>&1; do
    if ! kill -0 "$xvfb" 2>/dev/null || (( SECONDS >= deadline )); then
        printf 'Xvfb did not open display %s.\n' "$DISPLAY" >&2
        exit 1
    fi
    sleep 0.25
done
openbox >/dev/null 2>&1 &
dbus-send --session --dest=org.a11y.Bus --type=method_call --print-reply \
    /org/a11y/bus org.a11y.Bus.GetAddress >/dev/null
# docker exec does not inherit the session bus environment.
umask 077
printf '%s\n' "$DBUS_SESSION_BUS_ADDRESS" > "$XDG_RUNTIME_DIR/bus"
exec /usr/bin/python3 /opt/hopper/bench/desktop/observer.py
