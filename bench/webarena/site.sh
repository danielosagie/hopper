#!/bin/sh
set -eu

site=${1:?Pass shopping_admin, gitlab or reddit.}
operation=${2:-start}
variant=${3:-canonical}
name="f31-$site"
network=f31-isolated

case "$site" in
  shopping_admin) port=7780; image=shopping_admin_final_0719; target=80 ;;
  gitlab) port=8023; image=gitlab-populated-final-port8023; target=8023 ;;
  reddit) port=9999; image=postmill-populated-exposed-withimg; target=80 ;;
  *) echo "Unknown benchmark site: $site" >&2; exit 2 ;;
esac
case "$variant" in
  canonical) ;;
  verified) image="am1n3e/webarena-verified-$site" ;;
  *) echo 'Pass canonical or verified.' >&2; exit 2 ;;
esac

if [ "$operation" = stop ]; then
  exec docker stop "$name"
fi
if [ "$operation" != start ] && [ "$operation" != reset ]; then
  echo 'Pass start, stop or reset.' >&2
  exit 2
fi

if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create --internal "$network" >/dev/null
fi
test "$(docker network inspect --format '{{.Internal}}' "$network")" = true

swap_over_limit() {
  awk '/^SwapTotal:/ { total=$2 } /^SwapFree:/ { free=$2 } END { exit !(total && (total-free)/total > 0.9) }' /proc/meminfo
}
if swap_over_limit; then
  docker ps --filter "network=$network" --format '{{.Names}}' | while read -r running; do
    case "$running" in f31-*) docker stop "$running" ;; esac
  done
  while swap_over_limit; do sleep 15; done
fi
if [ "$operation" = reset ] && docker container inspect "$name" >/dev/null 2>&1; then
  docker stop "$name" >/dev/null
  docker rm --volumes "$name" >/dev/null
fi
if docker container inspect "$name" >/dev/null 2>&1; then
  docker start "$name" >/dev/null
else
  if [ "$site" = gitlab ] && [ "$variant" = canonical ]; then
    set -- /opt/gitlab/embedded/bin/runsvdir-start
  else
    set --
  fi
  docker run -d --name "$name" --network "$network" --publish "127.0.0.1:$port:$target" "$image" "$@" >/dev/null
fi

wait_for_http() {
  limit=$1
  until curl -sf --max-time 4 --connect-to "127.0.0.1:$port:$address:$target" "http://127.0.0.1:$port/" -o /dev/null; do
    if swap_over_limit; then
      docker stop "$name" >/dev/null
      while swap_over_limit; do sleep 15; done
      docker start "$name" >/dev/null
      address=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$name")
    fi
    limit=$((limit-1))
    if [ "$limit" -le 0 ]; then docker logs --tail 20 "$name" >&2; return 1; fi
    sleep 3
  done
}
address=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$name")

case "$site/$variant" in
  shopping_admin/canonical)
    wait_for_http 120
    docker exec "$name" /var/www/magento2/bin/magento setup:store-config:set --base-url="http://127.0.0.1:$port"
    docker exec "$name" mysql -u magentouser -pMyPassword magentodb -e "UPDATE core_config_data SET value='http://127.0.0.1:$port/' WHERE path = 'web/secure/base_url';"
    docker exec "$name" /var/www/magento2/bin/magento config:set admin/security/password_is_forced 0
    docker exec "$name" /var/www/magento2/bin/magento config:set admin/security/password_lifetime 0
    docker exec "$name" /var/www/magento2/bin/magento cache:flush
    ;;
  gitlab/canonical)
    docker exec "$name" update-permissions
    docker exec "$name" sed -i "s|^external_url.*|external_url 'http://127.0.0.1:$port'|" /etc/gitlab/gitlab.rb
    docker exec "$name" gitlab-ctl reconfigure
    ;;
esac
wait_for_http 180
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' "$name"
