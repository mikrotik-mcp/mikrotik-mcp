# MikroTik Proxy Portal

Users sign in to a single HTTPS portal with their RADIUS account. MCP supplies their effective protocol grants, personal profiles, session history and usage. Administrators manage the account in **Users & VPN → RADIUS & UM → Protocol access**. See the [portal setup and policy guide](../../docs/content/docs/guides/proxy-portal.md) for dashboard configuration, the private bridge and TLS.

## Protocols and deployment targets

| Protocol         | Runtime                                                                                                                                                 | Setup                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| OpenVPN          | RouterOS OpenVPN server. The portal delivers the assigned client profile. The `portal` image also includes the private OpenVPN RADIUS policy forwarder. | [OpenVPN authorization](../../docs/content/docs/guides/proxy-portal.md#enforce-openvpn-access-at-reconnect) |
| WireGuard        | RouterOS WireGuard interface and per-account peer. The portal checks the peer before delivering the assigned configuration.                             | [Assign a personal profile](../../docs/content/docs/guides/proxy-portal.md#give-an-account-access)          |
| WhatsApp Proxy   | `portal` target. This image serves the public account portal and relays WhatsApp chat and media.                                                        | [Listener ports, certificates and mounts](relays/whatsapp/README.md)                                        |
| SOCKS5           | `socks5` target. Dante authenticates against RADIUS; the Rust gate applies account policy and records traffic.                                          | [Dante, RADIUS and usage mounts](relays/socks5/README.md)                                                   |
| Telegram MTProxy | `telegram` target. The Telemt gateway handles personal secrets and exposes a private management API.                                                    | [Telemt configuration and telemetry](relays/telegram/README.md)                                             |

## Build and test

From the repository root, enter the shared build context and run the workspace tests. Cargo builds both Rust crates against one lockfile. Docker Bake builds all three RouterOS images for the local Docker architecture.

```sh
cd deployments/portal
cargo test --locked --workspace
docker buildx bake --load
```

To rebuild one image, pass its target name, for example `docker buildx bake portal --load`. The public portal is the default target for `docker build .`. Existing RouterOS installations use the same entrypoints, environment variables, mount paths and per-protocol Docker Hub repositories. Configure each upstream on its private interface and expose the ports in its setup guide.

## Publish a release

Use the Dockerfile and `.` build context from this directory. The [WhatsApp and portal](relays/whatsapp/README.md), [SOCKS5](relays/socks5/README.md) and [MTProxy](relays/telegram/README.md) guides give the exact repository name, target, functional checks and digest promotion steps for each image. Publish the versioned multi-platform index, verify its AMD64 and ARM64 images, then promote that same index digest to `latest`.
