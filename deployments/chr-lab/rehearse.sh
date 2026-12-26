#!/bin/sh
# A single disposable guest, no external network or published ports.
set -eu
slot="$1"
case "$slot" in 2231|2232) ;; *) exit 1 ;; esac
disk="/tmp/guest-$slot.img"
cp /images/chr-7.25.3.img "$disk"
timeout 900 qemu-system-x86_64 -M pc -cpu qemu64 -m 256 \
  -drive file="$disk",if=virtio,format=raw \
  -nic "user,restrict=on,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:$slot-:22" \
  -display none -monitor none -serial none || exit 1
unlink "$disk"
touch "/tmp/destroyed-$slot"
