#!/bin/sh
set -eu

# Management stays on restricted user networking. Only the two guests in
# this container can exchange Ethernet frames on the optional second NIC.
guest() {
  socat TCP-LISTEN:"$1",reuseaddr,fork TCP:127.0.0.1:"$2" &
  forward="user,model=virtio-net-pci,restrict=on,mac=52:54:00:12:35:${2#22},hostfwd=tcp:127.0.0.1:$2-:22"
  console=$3
  shift 3
  exec qemu-system-x86_64 -M pc -cpu qemu64 -m 768 \
    -drive file=/chr.img,if=virtio,format=raw,snapshot=on \
    -display none -monitor none -serial "file:/tmp/$console" -nic "$forward" "$@"
}

if [ "${CHR_PAIR:-}" = 1 ]; then
  guest 2223 2201 peer -netdev socket,id=lan,udp=127.0.0.1:4000,localaddr=127.0.0.1:4001 \
    -device virtio-net-pci,netdev=lan,mac=52:54:00:12:34:02 &
  set -- -netdev socket,id=lan,udp=127.0.0.1:4001,localaddr=127.0.0.1:4000 \
    -device virtio-net-pci,netdev=lan,mac=52:54:00:12:34:01
fi
guest 2222 2200 console "$@"
