#!/bin/sh
set -eu
if [ -n "${H4_PHOTOPEA_CERT_PIN:-}" ]; then
  set -- '--host-resolver-rules=MAP www.photopea.com 127.0.0.4' "--ignore-certificate-errors-spki-list=$H4_PHOTOPEA_CERT_PIN" "$@"
fi
exec "$H4_CHROMIUM" --remote-debugging-port=9222 --window-size=1280,800 --disable-gpu --disable-breakpad --disable-crash-reporter "$@"
