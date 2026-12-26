#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
cache="$PWD/.cache/chr-test/stable"
mkdir -p "$cache"
rm -f "$cache/channel.txt"
. deployments/chr-lab/archives.sh
archive 7.25.2 chr-7.25.2.img.zip b0df0acb3f2070fb94d9e30bd8a8566bb622034786bb4f759f837cf2aa05bacb
export BOOT_VERSION=7.25.2
lab_compose() {
  docker compose -p "chr-channel-$$" -f deployments/chr-lab/stable.yaml -f deployments/chr-lab/channel.yaml "$@"
}
trap 'lab_compose down -v' EXIT
lab_compose build router
lab_compose up --no-build -d
lab_compose exec -T router bun --no-env-file tests/chr-stable/channel.ts
lab_compose exec -T router cat /tmp/chr/passed > "$cache/channel.txt"
