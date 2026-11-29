#!/usr/bin/env bash
set -euo pipefail
export DBUS_SESSION_BUS_ADDRESS
DBUS_SESSION_BUS_ADDRESS=$(cat /run/desktop/bus)
app="$1"
shift
case "$app" in
  chrome) exec google-chrome --no-sandbox --no-first-run --disable-background-networking \
    --remote-debugging-port=9222 --user-data-dir=/home/hopper/.local/state/hopper/chrome-session "$@" ;;
  code) export DONT_PROMPT_WSL_INSTALL=1
    exec code --no-sandbox --disable-workspace-trust --skip-welcome \
      --remote-debugging-port=9223 --force-renderer-accessibility "$@" ;;
  libreoffice) exec libreoffice --nologo --norestore --nodefault \
    '--accept=socket,host=127.0.0.1,port=2002;urp;StarOffice.ComponentContext' "$@" ;;
  terminal) exec xterm -geometry 100x32 -title "Hopper terminal" -e script -qf /run/desktop/terminal.log ;;
  file-manager) exec thunar "$@" ;;
  gimp|thunderbird|vlc) exec "$app" "$@" ;;
  *) exit 64 ;;
esac
