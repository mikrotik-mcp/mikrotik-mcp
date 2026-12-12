#!/bin/sh
# Usage: sh tests/media-failover.sh IMAGE
# Two isolated TLS origins share the media DNS name. Stop the actual winner
# and verify that the next connection reaches a different certificate.
set -eu
image=${1:?Pass the WhatsApp relay image to test}
network="wa-media-$$"
proxy="$network-proxy"
cleanup() {
    docker rm -f "$network-a" "$network-b" "$proxy" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null
}
docker network create --internal "$network" >/dev/null
trap cleanup EXIT
for origin in a b; do
    docker run -d --name "$network-$origin" --hostname "$origin" --network "$network" \
        --network-alias whatsapp.net --network-alias g.whatsapp.net --entrypoint sh "$image" -c '
        openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=$HOSTNAME -keyout /tmp/key -out /tmp/crt 2>/dev/null &&
        exec openssl s_server -quiet -www -key /tmp/key -cert /tmp/crt -accept 443' >/dev/null
done
docker run -d --name "$proxy" --network "$network" -e WA_ACCESS_MODE=public "$image" >/dev/null
probe() {
    docker exec "$proxy" sh -c 'curl -fksS --max-time 6 -v https://127.0.0.1:587/ -o /dev/null 2>&1' |
        sed -n 's/.*subject: CN=\([ab]\).*/\1/p'
}
sleep 5
first=$(probe)
test -n "$first"
docker stop -t 0 "$network-$first" >/dev/null
sleep 15
second=$(probe)
test -n "$second" && test "$first" != "$second" || exit 1
echo "Media TLS failover verified ($first to $second)"
