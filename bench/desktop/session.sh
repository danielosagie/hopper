#!/usr/bin/env bash
set -euo pipefail
export XDG_RUNTIME_DIR=/run/desktop
export HOPPER_DESKTOP_SOCKET="$XDG_RUNTIME_DIR/observer.sock"
Xvfb "$DISPLAY" -screen 0 1280x800x24 -nolisten tcp &
for attempt in {1..100}; do
    if xdpyinfo >/dev/null 2>&1; then break; fi
    sleep 0.05
done
xdpyinfo >/dev/null
openbox >/dev/null 2>&1 &
dbus-send --session --dest=org.a11y.Bus --type=method_call --print-reply \
    /org/a11y/bus org.a11y.Bus.GetAddress >/dev/null
# docker exec does not inherit the session bus environment.
umask 077
printf '%s\n' "$DBUS_SESSION_BUS_ADDRESS" > "$XDG_RUNTIME_DIR/bus"
exec /usr/bin/python3 /opt/hopper/bench/desktop/observer.py
