# MikroTik MCP Portal Atlas

Portal Atlas is the official account portal for MikroTik MCP. Users sign in with their RADIUS credentials, download their own VPN profiles, open permitted proxy links and inspect their usage and devices. Administrators manage permissions in **Users & VPN → RADIUS & UM → Protocol access**.

## Install on RouterOS

Use the official Docker Hub image `alimaster/mikrotik-portal-atlas:1.7.2`. The repository provides ARM64 and AMD64 variants and a `latest` tag. Record the version and image digest when deploying. [Portal Atlas image tags](https://hub.docker.com/r/alimaster/mikrotik-portal-atlas/tags)

1. Verify that the installed MCP release includes **Users & VPN → Portal Atlas** and the private portal bridge. MCP 6.32.0 predates this integration. Check the [official MCP releases](https://github.com/mikrotik-mcp/mikrotik-mcp/releases) for a release with Portal Atlas support.
2. On the container-enabled router, select the Docker Hub registry and set **Remote Image** to `alimaster/mikrotik-portal-atlas:1.7.2`. Assign a private VETH and a dedicated root directory on persistent storage.
3. Configure the private bridge, RADIUS NAS identity, secret files, persistent mounts and HTTPS ingress for your hostname. The web guide lists the exact paths, environment settings and ports. [Portal installation guide](https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal#publish-the-portal)
4. Verify a RADIUS login and access to a personal profile from a separate network. For upgrades, retain the previous image and back up the mounted state before switching traffic.

## Connected services

| Service          | Who serves the connection                                                                                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenVPN          | RouterOS serves OpenVPN. Portal Atlas delivers the assigned file and includes the private OpenVPN RADIUS policy forwarder. [Reconnect authorization](https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal#enforce-openvpn-access-at-reconnect) |
| WireGuard        | RouterOS hosts the interface and peer. The portal checks the account's peer before delivering its assigned configuration. [Profile assignment](https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal#give-an-account-access)                    |
| WhatsApp Proxy   | Portal Atlas includes both chat and media listeners. [Listener ports, certificates and mounts](relays/whatsapp/README.md)                                                                                                                             |
| SOCKS5           | The dedicated SOCKS5 relay authenticates against RADIUS, enforces account policy and records traffic. [SOCKS5 setup](relays/socks5/README.md)                                                                                                         |
| Telegram MTProxy | The dedicated Telemt relay handles personal secrets and exposes a private management API. [Telegram setup](relays/telegram/README.md)                                                                                                                 |

## Public WhatsApp access

Portal Atlas requires sign-in for WhatsApp by default. To offer a public WhatsApp link on the sign-in page, keep `WA_ACCESS_MODE=radius`, configure the private bridge, set `WA_PUBLIC_RELAY=true` on the portal container and restart it. Anyone who knows the address can then use the WhatsApp chat and media listeners. RADIUS grants, IP approvals and individual revocations no longer restrict these listeners. Traffic counts as shared usage. Other services and account data still require authentication.

Check the hostname and both ports in the `publicWhatsApp` field of `/healthz`. Remove `WA_PUBLIC_RELAY` and restart to restore account-based access. Setting `WA_ACCESS_MODE=public` instead disables the central portal process.
