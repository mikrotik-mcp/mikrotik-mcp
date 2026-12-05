---
title: "SOCKS5 and Telegram MTProxy images"
description: "Pull, configure and publish the two proxy images used by the RADIUS protocol-access dashboard."
---

| Image on Docker Hub                                                                           | Client traffic                                         | Access and accounting                                                                                                                          |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [alimaster/mikrotik-socks5-access](https://hub.docker.com/r/alimaster/mikrotik-socks5-access) | SOCKS5 on TCP 1080, with optional TLS on the same port | Dante authenticates against RADIUS. The Rust gate applies per-account restrictions and persists traffic counters.                              |
| [alimaster/mikrotik-telemt-usage](https://hub.docker.com/r/alimaster/mikrotik-telemt-usage)   | Telegram MTProxy on the port in `config.toml`          | Telemt authenticates personal secrets. The dashboard associates them with User Manager accounts and reads per-user metrics over private HTTPS. |

Both images support `linux/amd64` and `linux/arm64`. To pull release 1.0.0 on a Docker host, run the command for the service you use.

```sh
docker pull docker.io/alimaster/mikrotik-socks5-access:1.1.0
docker pull docker.io/alimaster/mikrotik-telemt-usage:1.1.0
```

## Configure SOCKS5

1. Register the proxy's RADIUS request source as a NAS in User Manager and give it a shared secret. Set the container's `RADIUS_SERVER` to the reachable IPv4 address and authentication port, such as `192.0.2.1:1812`.
2. Mount a private directory read-only at `/run/socks-private/tls` containing `radius.secret` (24–128 alphanumeric characters), `server.crt` and `server.key`. The service starts both plain SOCKS5 and TLS listeners behind TCP 1080. Telegram's native SOCKS5 mode sends the username and password without transport encryption.
3. Mount the router's policy directory read-only at `/run/socks-access`. Create a regular `policy-v1` file there and grant UID 65534 permission to traverse the directory and read the policy. Mount a separate writable directory at `/run/socks-usage` for the `usage-v1.json` counter snapshot.
4. On RouterOS, assign the container a VETH and apply the desired forwarding, NAT and routing rules for that address. In the dashboard device configuration, set `socks5.containerName` to the container's name and `socks5.accessDirectory` to the router-side policy path. Use that path plus `-usage` as the router-side usage directory.

To exercise the setup, authenticate with a test account, make a SOCKS5 TCP connection and check its counters in **Users & VPN → SOCKS5**. The first collection establishes a baseline. To deny the account's SOCKS5 access, select it in **RADIUS & UM → Protocol access → SOCKS5**. [SOCKS5 configuration and Docker run example](https://github.com/mikrotik-mcp/mikrotik-mcp/tree/master/deployments/portal/relays/socks5)

## Configure Telegram MTProxy

1. Mount a writable, persistent directory at `/data`. Supply the Telemt configuration as `/data/config.toml`, the management TLS certificate as `/data/admin.crt` and its private key as `/data/admin.key`. The image includes Telemt 3.5.17 and the management proxy.
2. In Telemt, enable per-user telemetry, set `server.metrics_listen` to `127.0.0.1:9092` and `server.api.listen` to `127.0.0.1:9093`. Set `auth_header = "Bearer …"` in `[server.api]` using your own random token. Restart the container after rotating it.
3. Forward the configured Telegram listener (for example TCP 2443) to clients. Restrict the HTTPS management port, TCP 9444, to the dashboard host. The private HTTPS origin serves both Telemt's administration API and authenticated `GET /metrics`.
4. Set `mtproxy.apiUrl` to that HTTPS origin, `mtproxy.tokenFrom` to the token file on the dashboard host, and `mtproxy.usageMetrics` to `true`. For a privately issued certificate, set `mtproxy.caFile` to its issuing CA. In **RADIUS & UM → Protocol access → Telegram MTProxy**, issue a personal link, connect with Telegram and check subsequent usage in **Users & VPN → Telegram MTProxy**.

The deployment README includes the Telemt settings and startup command. The dashboard guide covers QR codes, expiry, revocation and the meaning of the usage counters. [Telemt configuration and Docker run example](https://github.com/mikrotik-mcp/mikrotik-mcp/tree/master/deployments/portal/relays/telegram) · [Telegram proxy dashboard](/docs/dashboard/telegram-proxies)

## Publish a release to Docker Hub

From the repository root, sign in with push access to the two `alimaster` repositories. Use a Buildx builder that lists both Linux platforms. Set `VERSION` to a new release number each time.

```sh
docker login --username alimaster
docker buildx inspect --bootstrap
VERSION=1.0.0
SOCKS_IMAGE=docker.io/alimaster/mikrotik-socks5-access
TELEMT_IMAGE=docker.io/alimaster/mikrotik-telemt-usage

docker buildx build --platform linux/amd64,linux/arm64 --provenance=false --sbom=false \
  --tag "${SOCKS_IMAGE}:${VERSION}" --push --target socks5 deployments/portal
docker buildx build --platform linux/amd64,linux/arm64 --provenance=false --sbom=false \
  --tag "${TELEMT_IMAGE}:${VERSION}" --push --target telegram deployments/portal

docker buildx imagetools inspect "${SOCKS_IMAGE}:${VERSION}"
docker buildx imagetools inspect "${TELEMT_IMAGE}:${VERSION}"
```

For each image, confirm that both runnable platforms appear and copy the top-level `Digest` from its inspection. Pull and exercise that digest with the mounts and checks above. Once both services pass, promote each tested index to `latest` with its respective digest.

```sh
SOCKS_DIGEST=sha256:REPLACE_WITH_SOCKS_INDEX_DIGEST
TELEMT_DIGEST=sha256:REPLACE_WITH_TELEMT_INDEX_DIGEST
docker buildx imagetools create --tag "${SOCKS_IMAGE}:latest" "${SOCKS_IMAGE}@${SOCKS_DIGEST}"
docker buildx imagetools create --tag "${TELEMT_IMAGE}:latest" "${TELEMT_IMAGE}@${TELEMT_DIGEST}"
docker buildx imagetools inspect "${SOCKS_IMAGE}:latest"
docker buildx imagetools inspect "${TELEMT_IMAGE}:latest"
```

Compare each `latest` digest with the corresponding versioned digest. Use the version tag or digest when selecting an image for a router. [RouterOS container deployment](/docs/guides/routeros-containers)
