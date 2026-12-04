# Per-account SOCKS5 access

The home SOCKS5 container sends its native listener and its decrypted TLS connections to this loopback gate on TCP 1082. The gate accepts SOCKS5 username/password authentication, checks the account policy, and relays the original credentials to Dante on TCP 1081. Dante authenticates against User Manager through PAM/RADIUS and applies the destination ACLs. The gate leaves names case-sensitive, preserves their UTF-8 bytes, rejects control characters in usernames and rejects embedded NULs in credentials.

The application runs as UID/GID 65534. Its policy directory is mounted read-only at `/run/socks-access`. A regular `policy-v1` file enables the policy. An account is disabled when the directory contains `deny-` followed by the lowercase SHA-256 digest of its exact UTF-8 username. Removing the marker restores access. If the sentinel disappears or policy lookup fails, the gate denies access. A one-second timer rechecks active streams, including idle connections. Toggling a marker removes the affected user's sessions without restarting the proxy.

## Run the Docker image

The [Docker Hub image](https://hub.docker.com/r/alimaster/mikrotik-socks5-access) supports Linux AMD64 and ARM64. The source build packages the Go gate, Dante, the RADIUS PAM module, HAProxy and tini. HAProxy shares TCP 1080 between native SOCKS5 and SOCKS5 over TLS. Telegram's built-in SOCKS5 client uses the native connection and sends its SOCKS5 credentials in cleartext.

Prepare the following inputs before starting the container.

| Input             | Contents                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RADIUS_SERVER`   | Reachable RADIUS IPv4 address and UDP authentication port. Register the source address seen by RADIUS as a NAS with the matching shared secret and enable signed responses with Message-Authenticator.               |
| `./proxy-private` | Private directory containing `radius.secret` (24–128 alphanumeric characters), the PEM certificate chain `server.crt` and PEM private key `server.key`. Use a certificate valid for the hostname clients connect to. |
| `./proxy-policy`  | Directory with a regular `policy-v1` file. Give UID 65534 permission to traverse this directory and read the policy files.                                                                                           |
| `socks5-usage`    | Dedicated writable volume for per-user usage. The gate sets the directory owner to UID/GID 65534 at startup.                                                                                                         |

This example binds the listener to the Docker host's loopback interface. Set `RADIUS_SERVER` in your shell and put the three private files in `./proxy-private`.

```sh
export RADIUS_SERVER=192.168.88.1:1812
mkdir -p proxy-policy
chmod 0755 proxy-policy
touch proxy-policy/policy-v1
chmod 0644 proxy-policy/policy-v1
docker volume create socks5-usage
docker run -d --name socks5-access --restart unless-stopped \
  -p 127.0.0.1:1080:1080/tcp -e RADIUS_SERVER \
  --mount "type=bind,src=$PWD/proxy-private,dst=/run/socks-private/tls,readonly" \
  --mount "type=bind,src=$PWD/proxy-policy,dst=/run/socks-access,readonly" \
  --mount type=volume,src=socks5-usage,dst=/run/socks-usage \
  docker.io/alimaster/mikrotik-socks5-access:1.1.0
docker logs socks5-access
```

HAProxy and the Go gate drop privileges during startup. The supervisor starts as root to initialize mounts and the private RADIUS configuration. Dante selects `eth0` for outbound IPv4 connections. Set `SOCKS_EXTERNAL_IPV4` to an address on the container interface to select it explicitly. To block more destinations, set `SOCKS_DENY_CIDRS` to a space-separated list of IPv4 CIDRs.

### RouterOS

On a Linux ARM64 or AMD64-compatible RouterOS device with container support enabled, set the container registry to Docker Hub and use `alimaster/mikrotik-socks5-access:1.1.0` as the remote image. Assign a VETH with working DNS and a route to the RADIUS server. Configure the environment and mounts from the table above using their exact container paths. Leave the image's entrypoint in place. The VETH receives traffic on TCP 1080. The router's existing firewall, NAT and policy-routing rules control inbound access and the choice of fiber or tunnel.

For dashboard integration, set `socks5.containerName` to the RouterOS container name, set `socks5.accessDirectory` to the RouterOS policy directory and mount its sibling directory with `-usage` appended at `/run/socks-usage`. See the [Telegram proxy images guide](https://mikrotik-mcp.usestrict.dev/docs/guides/telegram-proxy-images).

## Build and publish

Run these commands from `deployments/socks5-access`. The Dockerfile builds the Go gate from source and assembles the runtime in a single filesystem layer. The build context includes only the source and packaging files.

```sh
go test -race ./...
docker buildx build --load -t socks5-access:local .
```

To publish a release, sign in with push access to the Docker Hub repository. Select a Buildx builder that supports both target architectures and set `VERSION` to the new release tag. The command omits attestation manifests from the image index for RouterOS consumers.

```sh
docker login --username alimaster
IMAGE=docker.io/alimaster/mikrotik-socks5-access
VERSION=1.1.0
docker buildx build --platform linux/amd64,linux/arm64 \
  --provenance=false --sbom=false \
  --tag "${IMAGE}:${VERSION}" --push .
docker buildx imagetools inspect "${IMAGE}:${VERSION}"
```

Check for `linux/amd64` and `linux/arm64`, then smoke-test the versioned image with a test RADIUS account. Copy the top-level `Digest` from the inspection output. Promote that exact index to `latest` and check that its digest matches.

```sh
DIGEST=sha256:...  # Replace with the verified index digest.
docker buildx imagetools create --tag "${IMAGE}:latest" "${IMAGE}@${DIGEST}"
docker buildx imagetools inspect "${IMAGE}:latest"
```

### Existing mounted deployments

Existing deployments can continue to supply the gate and its configuration as a read-only mount. Run the following command in this directory to cross-compile the gate.

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags '-s -w' -o /tmp/socks5-access .
```

Mount the matching binary, `start-socks` and `haproxy.cfg` together read-only under `/opt/socks5-access`. The updated HAProxy configuration requires an OpenSSL-enabled build and accepts TLS 1.2 or newer. Keep the existing TLS material at `/run/socks-private/tls`. Earlier ARM64 images also require their mounted HAProxy binary, loader and libraries at `/opt/socks-direct`. The startup command is `/bin/bash /opt/socks5-access/start-socks`. If an uploaded gate has mode 0644, the script copies it to a private executable file before launch.

## Per-account traffic accounting

For durable counters, add a separate read-write mount at `/run/socks-usage`. Its RouterOS source is the configured `socks5.accessDirectory` with `-usage` appended. Keep the existing policy mount read-only. The entrypoint gives the unprivileged gate ownership of the dedicated accounting directory and its regular `usage-v1.json` snapshot. The dashboard reads this file over scoped SFTP after verifying the named container and the exact mount. Without the usage mount, the gate continues serving SOCKS5 and the dashboard reports the source as unavailable.

Each successful SOCKS5 TCP CONNECT increments the authenticated user's connection count. Upstream and downstream counters measure payload bytes forwarded after Dante accepts the destination. This counts concurrent Telegram transports separately. The snapshot also includes the number of open connections per user. It stores usernames and counters. The cumulative usage file excludes credentials, client addresses, destinations and payloads.

The gate writes a complete snapshot by atomic rename every five seconds while counters change, publishes an idle heartbeat every minute, and attempts a final flush on graceful shutdown. The dashboard marks collection unavailable if the last publication is more than twenty minutes old or over five minutes ahead of its clock. A forced termination can lose the last unflushed interval. A restart resets the open-connection gauge and retains cumulative totals and the source epoch. A new empty volume starts a new epoch. Back up the snapshot together with its epoch when moving the service. In the dashboard the history begins when usage collection starts.

The same private usage directory carries a per-process `disconnect-v1` heartbeat. The dashboard writes a short-lived request to close one authenticated user's current sessions. The gate acknowledges after closing the sockets. The user's RADIUS account, SOCKS permission, other users and accumulated usage stay available. Reconnecting opens a new session.

## Connection audit

The source build writes `sessions-v1.json` in the same private usage mount. Each successful TCP CONNECT has an opaque session ID, the authenticated username, client IP, opening and last-observed times, end time on closure, and separate uploaded and downloaded payload bytes. Native SOCKS5 and TLS connections use the same TCP 1080 listener. HAProxy carries the original socket address through its private loopback listeners using PROXY v2. Preserve client source addresses at the router to distinguish callers behind different public IPs.

The relay journals connection starts and completions, updates the dashboard snapshot every five seconds during activity, and retains the most recent 2,048 completed or interrupted connections alongside live sessions. The eviction counter increases as older rows leave the relay. The dashboard can collect a short session after it ends. An interrupted session shows its last observed time and byte counts. Back up the entire private usage directory while the relay is stopped to preserve the audit journal and snapshot together. Earlier relay images provide cumulative usage only.
