#!/bin/sh
set -eu
umask 077
mkdir /tmp/fc-mitm
if [ "${FC_HOSTED_FIXTURES+x}" ]; then
  printf '%s\n' 'FC_HOSTED_FIXTURES is deprecated. Use HOPPER_HOSTED_FIXTURES.' >&2
  export HOPPER_HOSTED_FIXTURES="${HOPPER_HOSTED_FIXTURES-${FC_HOSTED_FIXTURES}}"
fi
if [ "${HOPPER_HOSTED_FIXTURES:-}" = 1 ]; then
  set -- --set ssl_verify_upstream_trusted_ca=/run/fc/fixture-ca.pem
fi
exec mitmdump -q --listen-host 127.0.0.1 --listen-port 8080 --mode regular \
  --set confdir=/tmp/fc-mitm --set connection_strategy=lazy --set upstream_cert=false \
  --set rawtcp=false --set http2=false --set http3=false --set websocket=false \
  --set body_size_limit=32m --set flow_detail=0 --set termlog_verbosity=error \
  "$@" -s hosted/policy.py
