#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
cache="$PWD/.cache/chr-test/stable"
mkdir -p "$cache"
rm -f "$cache/location.txt"
. deployments/chr-lab/archives.sh
archive 7.25.3 chr-7.25.3.img.zip ef2a64816834a4b178a7e21e2976377b3dd5c79dff4cba9d2e3deb3b0518b1d5
archive 7.25.3 all_packages-x86-7.25.3.zip 22dbb100defb05a4abcb34e1f6a9d6192becb17280362cfc5efe1cf362254884 \
  container-7.25.3.npk iot-7.25.3.npk rose-storage-7.25.3.npk user-manager-7.25.3.npk
chmod a+r "$cache"/*.npk "$cache/chr-7.25.3.img"
export BOOT_VERSION=7.25.3
lab_compose() {
  docker compose -p "chr-location-$$" -f deployments/chr-lab/stable.yaml -f deployments/chr-lab/location.yaml "$@"
}
usage="chr-location-$$:3.22"
archive_name=location.tar
trap 'lab_compose down -v; docker image rm "$usage"' EXIT
. deployments/chr-lab/usage-image.sh
lab_compose build router
lab_compose up --no-build -d
lab_compose exec -T router bun --no-env-file tests/chr-stable/provision.ts
lab_compose restart -t 10 router
lab_compose exec -T router bun --no-env-file tests/chr-stable/location.ts
lab_compose exec -T router cat /tmp/chr/passed > "$cache/location.txt"
