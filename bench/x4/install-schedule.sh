#!/bin/bash
set -euo pipefail

shared="$(realpath "$1")"
chrome="$(realpath "$2")"
playwriter="$(realpath "$(dirname "$3")")/$(basename "$3")"
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
unit_dir="$HOME/.config/systemd/user"
mkdir -p "$unit_dir" "$shared/setup"
[[ -x "$chrome" && -r "$playwriter/dist/extension/manifest.json" ]]
[[ -s "$shared/FROZEN" ]]
node "$root/bench/x4/build-lock.mjs"

install_job() {
  local name="$1" action="$2" calendar="$3" start="$4" until="$5"
  local unit="hopper-x4-lane-$name"
  cat > "$unit_dir/$unit.service" <<UNIT
[Unit]
Description=Hopper W3 $name
ConditionPathExists=$shared/FROZEN
StartLimitIntervalSec=0

[Service]
Type=exec
WorkingDirectory=$root
ExecCondition=/bin/bash -c 'now=\$\$(date +%%s); [[ \$\$now -ge \$\$(date -d "$start" +%%s) && \$\$now -lt \$\$(date -d "$until" +%%s) ]]'
ExecStart=/bin/bash "$root/bench/x4/campaign.sh" "$action" "$shared" "$chrome" "$playwriter"
Restart=on-failure
RestartSec=60s
TimeoutStopSec=90s
StandardOutput=append:$shared/setup/$name-service.log
StandardError=inherit
UNIT
  cat > "$unit_dir/$unit.timer" <<UNIT
[Unit]
Description=Schedule Hopper W3 $name

[Timer]
OnCalendar=$calendar
OnBootSec=30s
AccuracySec=1s
Persistent=true

[Install]
WantedBy=timers.target
UNIT
}

install_job playwriter playwriter '2026-12-06 16:00:00 America/New_York' '2026-12-06T16:00:00-05:00' '2026-12-07T01:30:00-05:00'
install_job hopper after-pin '2026-12-07 01:30:00 America/New_York' '2026-12-07T01:30:00-05:00' '2026-12-07T05:30:00-05:00'
install_job report report '2026-12-07 05:45:00 America/New_York' '2026-12-07T05:45:00-05:00' '2026-12-07T07:00:00-05:00'
install_job integrate integrate '2026-12-07 07:00:00 America/New_York' '2026-12-07T07:00:00-05:00' '2026-12-07T09:00:00-05:00'
systemd-analyze --user verify "$unit_dir"/hopper-x4-lane-*.{service,timer}
systemctl --user daemon-reload
systemctl --user enable --now hopper-x4-lane-{playwriter,hopper,report,integrate}.timer
systemctl --user list-timers --all 'hopper-x4-lane-*.timer' --no-pager
