#!/bin/sh
# Exercise both channel counters with local HTTP requests inside CHR.
set -eu
cat >/tmp/haproxy.cfg <<'END'
global
  stats socket /tmp/stats
  nbthread 1
defaults
  mode http
  timeout client 5s
  timeout connect 5s
  timeout server 5s
frontend haproxy_v4_https
  bind 127.0.0.1:8081
  default_backend wa
frontend haproxy_v4_xmpp
  bind 127.0.0.1:8082
  default_backend wa
frontend haproxy_v4_whatsapp_net
  bind 127.0.0.1:8083
  default_backend wa_whatsapp_net
backend wa
  server g_whatsapp_net_5222 127.0.0.1:8084
backend wa_whatsapp_net
  server whatsapp_net_443 127.0.0.1:8084
frontend sink
  bind 127.0.0.1:8084
  http-request return status 200 content-type text/plain string lab
END
haproxy -f /tmp/haproxy.cfg &
pid=$!
until [ -S /tmp/stats ]; do kill -0 "$pid"; sleep 1; done
for port in 8081 8082 8083; do
  test "$(wget -qO- "http://127.0.0.1:$port/")" = lab
done
epoch=$(tr -d '-' </proc/sys/kernel/random/uuid)
dir=/run/whatsapp-usage
while kill -0 "$pid"; do
  echo 'show stat' | socat - UNIX-CONNECT:/tmp/stats |
    awk -v epoch="$epoch" -v sampled="$(date +%s)" -v managed=false -v lease=null -f /counters.awk > "$dir/.snapshot"
  mv "$dir/.snapshot" "$dir/usage-v1.json"
  sleep 5
done
