# QEMU's DNS stub intercepts 10.0.2.2:53. Forward only on the private Compose
# interface to the same loopback BIND server that rejected the v7 write.
lab_compose exec -d router sh -ec '
  ip=$(hostname -i)
  socat UDP4-LISTEN:53,bind=$ip,reuseaddr,fork UDP4:127.0.0.1:53 &
  exec socat TCP4-LISTEN:53,bind=$ip,reuseaddr,fork TCP4:127.0.0.1:53'
lab_compose exec -d router qemu-system-x86_64 -M pc -cpu qemu64 -m 256 \
  -drive file=/images/chr-6.49.18.img,if=virtio,format=raw,snapshot=on \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2249-:22 -display none -monitor none -serial none
lab_compose exec -T router env CHR_LEGACY_DNS=1 bun --no-env-file tests/chr-stable/legacy-dns.ts
