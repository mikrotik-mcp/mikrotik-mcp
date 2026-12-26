#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
cache="$PWD/.cache/chr-test/stable"
mkdir -p "$cache/settings"
rm -f "$cache/exercised.txt"

archive() {
  path="$cache/$2"
  if [ ! -f "$path" ]; then
    curl -fsSL --retry 3 --proto '=https' -o "$path.part" "https://download.mikrotik.com/routeros/$1/$2"
    mv "$path.part" "$path"
  fi
  echo "$3  $path" | shasum -a 256 -c -
  shift 3
  unzip -qo "$path" "$@" -d "$cache"
}

archive 7.25.2 chr-7.25.2.img.zip b0df0acb3f2070fb94d9e30bd8a8566bb622034786bb4f759f837cf2aa05bacb
archive 7.25.3 chr-7.25.3.img.zip ef2a64816834a4b178a7e21e2976377b3dd5c79dff4cba9d2e3deb3b0518b1d5
archive 7.25.3 all_packages-x86-7.25.3.zip 22dbb100defb05a4abcb34e1f6a9d6192becb17280362cfc5efe1cf362254884 \
  container-7.25.3.npk iot-7.25.3.npk rose-storage-7.25.3.npk user-manager-7.25.3.npk
HOME="$cache/settings" bun --no-env-file tests/chr-stable/assets.ts

lab_compose() {
  docker compose -p "chr-stable-$$" -f deployments/chr-lab/stable.yaml "$@"
}
run_phase() {
  lab_compose exec -T router bun --no-env-file "tests/chr-stable/$1.ts"
}

ref=alpine@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
tag="chr-fixture-$$:3.22"
docker pull --platform linux/amd64 "$ref"
docker tag "$ref" "$tag"
trap 'lab_compose down -v; docker image rm "$tag"' EXIT
docker image save --platform linux/amd64 -o "$cache/alpine.tar" "$tag"
chmod a+r "$cache/library.db" "$cache/alpine.tar" "$cache"/*.npk "$cache/firmware"/*.npk "$cache"/*.img

export BOOT_VERSION=7.25.2
lab_compose build router
lab_compose up -d --no-build
run_phase upgrade
lab_compose exec -T router cat /tmp/chr/passed > "$cache/results"

export BOOT_VERSION=7.25.3
lab_compose up -d --no-build --force-recreate
run_phase provision
# Power-cycle the same writable disks to confirm Device Mode.
lab_compose restart -t 10 router
for phase in device services endpoints history memory application reset; do
  run_phase "$phase"
done
lab_compose exec -T router cat /tmp/chr/passed >> "$cache/results"
printf '%s\n' firmware_repo_fetch download_ip_databases lookup_ip_intelligence >> "$cache/results"
sort -u "$cache/results" > "$cache/exercised.txt"
wc -l "$cache/exercised.txt"
