#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
cache="$PWD/.cache/chr-test/special"
mkdir -p "$cache"
. deployments/chr-lab/archives.sh
archive 7.25.3 chr-7.25.3.img.zip ef2a64816834a4b178a7e21e2976377b3dd5c79dff4cba9d2e3deb3b0518b1d5
archive 7.25.3 chr-7.25.3-arm64.img.zip f0919b8123793934fe3975c3fb3945f6f10258a005c52db712dc5ace9bb8e30e
archive 7.25.3 all_packages-arm64-7.25.3.zip 5dd09decf8d20bcbe29d28d517bfed2f526807fe006de2ba50e1634bc2db9a52 \
  zerotier-7.25.3-arm64.npk user-manager-7.25.3-arm64.npk rose-storage-7.25.3-arm64.npk
echo "26a99c0742a6a0e9d55a9c566ed17be3bca11e1c89920930abfcaa82e86d881a  $cache/chr-7.25.3.img" | shasum -a 256 -c -
case "$(docker info --format '{{.Architecture}}')" in
  aarch64|arm64) arch=aarch64; digest=c80b0159b41cf410b2a87cf62676d67a16a537bd7207602b60dd9ce56e14d1f6 ;;
  amd64|x86_64) arch=x86_64; digest=f1591635849e0aad31f147692b21726da2f49499aae3ece79f8760c92925133a ;;
  *) exit 1 ;;
esac
pkg="telemt-$arch-linux-musl.tar.gz"
if [ ! -f "$cache/$pkg" ]; then
  curl -fsSL --retry 3 --proto '=https' -o "$cache/$pkg.part" "https://github.com/telemt/telemt/releases/download/3.5.17/$pkg"
  mv "$cache/$pkg.part" "$cache/$pkg"
fi
echo "$digest  $cache/$pkg" | shasum -a 256 -c -
chmod a+r "$cache/$pkg" "$cache"/*.img "$cache"/*.npk

lab_compose() {
  docker compose -p "chr-special-$$" -f deployments/chr-lab/special.yaml "$@"
}
guest() {
  lab_compose exec -T router "$@"
}
phase() {
  guest bun --no-env-file "tests/chr-stable/$1.ts"
}

zeek=zeek/zeek@sha256:753a694a1fc3a3447f3be02d5a0b80ac77f70b47d298de736e855e6d9799a3fa
docker pull --platform linux/amd64 "$zeek"
trap 'lab_compose down -v' EXIT
lab_compose build router
lab_compose up -d --no-build
phase arm
# The first boot's SSH connections are complete. Let the real history window elapse.
start=$(date +%s)
for port in 2231 2232; do
  lab_compose exec -d router sh /rehearse.sh "$port"
done

# Wait for migrations, then provision one read-only inventory with a single record.
until guest sh -c 'wget -qO /dev/null http://netbox:8080/login/' 2>/dev/null; do
  [ $(($(date +%s) - start)) -lt 420 ] || exit 1
  sleep 5
done
lab_compose exec -T netbox python manage.py shell <<'PY'
from users.models import Token, User
from ipam.models import IPAddress
from users.models import ObjectPermission
from django.contrib.contenttypes.models import ContentType
user=User.objects.get_or_create(username="inventory")[0]
permission=ObjectPermission.objects.get_or_create(name="Read IPv4 inventory",actions=["view"])[0]
permission.object_types.add(ContentType.objects.get_for_model(IPAddress).pk)
permission.users.add(user)
Token.objects.create(user=user,key="1"*40,write_enabled=False)
IPAddress.objects.create(address="192.0.2.10/32",status="active")
PY
phase netbox
guest env CHR_REHEARSAL=1 bun --no-env-file tests/chr-stable/recovery.ts
# ARM CHR omits RouterBOARD sections during export. Use x86 for the
# required full pre-change snapshot before testing a two-VRF rollback.
lab_compose exec -d router sh -ec 'exec qemu-system-x86_64 -M pc -cpu qemu64 -m 384 -drive file=/images/chr-7.25.3.img,if=virtio,format=raw,snapshot=on -netdev user,id=main,hostfwd=tcp:127.0.0.1:2240-:22 -device virtio-net-pci,netdev=main -netdev user,id=exit -device virtio-net-pci,netdev=exit -display none -monitor none -serial null -serial unix:/tmp/modem.sock,server=on,wait=off'
guest env CHR_PATHS=1 bun --no-env-file tests/chr-stable/sms.ts
guest env CHR_PATHS=1 bun --no-env-file tests/chr-stable/paths.ts

remaining=$((start + 605 - $(date +%s)))
if [ "$remaining" -gt 0 ]; then sleep "$remaining"; fi
guest bun --no-env-file -e 'import {q} from "./tests/chr-stable/lab"; await q(":put 1"); process.exit(0)'
sleep 2
# Confine the capture and Zeek logs to ephemeral containers. No host pcap or raw log artifact.
guest cat /tmp/guest.pcap | docker run --rm -i --platform linux/amd64 --network none --entrypoint sh "$zeek" \
  -ec 'cd /tmp; cat >guest.pcap; zeek -Cr guest.pcap LogAscii::use_json=T; cat conn.log' | phase veyr
guest cat /tmp/chr/passed > "$cache/results"
sort -u "$cache/results" > "$cache/exercised.txt"
wc -l "$cache/exercised.txt"
