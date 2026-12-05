# Telegram MTProxy with private usage metrics

`alimaster/mikrotik-telemt-usage` runs the Telegram proxy and its private management gateway in one container. The release includes Telemt 3.5.17 with session control and bundles HAProxy, stunnel and tini for Linux AMD64 and ARM64. The MikroTik MCP project packages this image independently. The upstream copyright and license are included at `/usr/share/doc/telemt/LICENSE`. [Docker Hub](https://hub.docker.com/r/alimaster/mikrotik-telemt-usage) · [Upstream release](https://github.com/telemt/telemt/releases/tag/3.5.17)

| Container port | Purpose                                                           | Where to expose it                       |
| -------------- | ----------------------------------------------------------------- | ---------------------------------------- |
| TCP 2443       | Telegram client connections                                       | Public proxy address                     |
| TCP 9444       | HTTPS for the Telemt control API and authenticated `GET /metrics` | Loopback or a private management network |

## Run the image

Mount a writable directory at `/data`. Telemt saves user changes by replacing `config.toml`, so it needs write access to the directory. Provide `/data/admin.crt` (PEM certificate chain) and `/data/admin.key` (PEM private key) for the private management address.

If you already operate Telemt, keep your data and user settings. Configure `server.metrics_listen` as `127.0.0.1:9092`, `server.api.listen` as `127.0.0.1:9093` and `general.telemetry.user_enabled` as `true`. Enable the API and set a single quoted `auth_header = "Bearer …"` on its own line in `[server.api]`. The gateway reads this header on startup. Restart the container when rotating the bearer.

For a new installation, run the following in a new private data directory. Replace `proxy.example.net` with the public hostname Telegram clients will use. This example starts in secure MTProxy mode with direct Telegram connections. Telemt requires at least one configured user, so the example creates a disabled bootstrap entry. Issue personal credentials from the RADIUS manager in the dashboard.

```sh
umask 077
mkdir -m 700 telemt-data
TELEGRAM_HOST=proxy.example.net
openssl rand -hex 32 > telemt.token

cat > telemt-data/config.toml <<TOML
[general]
use_middle_proxy = false

[general.modes]
classic = false
secure = true
tls = false

[general.links]
public_host = "${TELEGRAM_HOST}"
public_port = 2443

[general.telemetry]
user_enabled = true

[server]
port = 2443
metrics_listen = "127.0.0.1:9092"
metrics_whitelist = ["127.0.0.1/32"]

[[server.listeners]]
ip = "0.0.0.0"

[server.api]
enabled = true
listen = "127.0.0.1:9093"
whitelist = ["127.0.0.1/32"]
auth_header = "Bearer $(cat telemt.token)"
read_only = false

[censorship]
mask = false
tls_emulation = false

[access.users]
bootstrap = "$(openssl rand -hex 16)"

[access.user_enabled]
bootstrap = false
TOML
```

For a local dashboard, create a certificate for the loopback address. For a dashboard on another machine, supply a certificate for its private API hostname and bind the management port to the corresponding private interface.

```sh
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
  -keyout telemt-data/admin.key -out telemt-data/admin.crt

docker run -d --name mikrotik-telemt-usage --restart unless-stopped \
  -p 2443:2443/tcp -p 127.0.0.1:9444:9444/tcp \
  --mount "type=bind,src=${PWD}/telemt-data,dst=/data" \
  docker.io/alimaster/mikrotik-telemt-usage:1.1.0
```

Check the management gateway. The first request should return 403. The authenticated requests should each return 200.

```sh
ORIGIN=https://127.0.0.1:9444
curl --cacert telemt-data/admin.crt -so /dev/null -w '%{http_code}\n' "${ORIGIN}/metrics"
for endpoint_path in /metrics /v1/users; do
  printf 'Authorization: Bearer %s\n' "$(cat telemt.token)" | \
    curl --cacert telemt-data/admin.crt -fsS -H @- -o /dev/null -w '%{http_code}\n' "${ORIGIN}${endpoint_path}"
done
```

Set the dashboard device's `mtproxy.apiUrl` to the private HTTPS origin, `mtproxy.tokenFrom` to `file:/absolute/path/to/telemt.token`, `mtproxy.caFile` to the trusted CA certificate (the public `admin.crt` for the local example), and `mtproxy.usageMetrics` to `true`. The dashboard stores sampled upload, download, connection counts and concurrency by managed username. [Dashboard setup for the proxy images](https://mikrotik-mcp.usestrict.dev/docs/guides/telegram-proxy-images)

## Connection audit

Per-session audit requires a release that exposes `GET /v1/mcp/session-audit` on the private HTTPS API. Release 1.1.0 provides counters and disconnect controls. Check the release notes for audit support before upgrading. The gateway requires the configured bearer and Telemt requires user telemetry to be enabled. The dashboard resolves the native credential to its User Manager name for the selected device. A published 1.1.0 container supports session control and aggregate metrics. Build this checkout to enable individual session records.

Each successfully authenticated and admitted client socket gets a random persistent ID. A reconnect or a second socket using the same secret gets its own ID. The audit records the peer IP as seen by Telemt, UTC start time, last observation, disconnect time, and bytes read from and written to that client after authentication. Counts include MTProxy stream framing and exclude the initial handshake and outer TLS or TCP framing. A zero-byte record represents an admitted client that exchanged no subsequent data. Telemt cannot identify individual devices sharing a Telegram secret.

The relay keeps up to 2,048 active and 2,048 recently completed records. The private snapshot reports a cumulative `evicted` count when those bounds discard history or prevent tracking an additional active connection. The dashboard can collect a completed connection even if both endpoints of its lifetime fell between polls. Every 30 seconds the relay checkpoints changes and current sessions by atomically replacing the mode-0600 file `/data/mcp-session-audit-v1.json`. Mount persistent storage at `/data` to retain these addresses and counters across upgrades. After a crash, an active checkpoint is reported as interrupted with its last observed duration. Activity since the most recent checkpoint may be absent from the relay after a restart.

## Session control

The private authenticated endpoint `GET /v1/mcp/session-control` advertises session control and whether writes are enabled. The dashboard resolves the selected router and User Manager account into its existing private Telemt username. `POST /v1/users/{username}/disconnect` signals that user's current native session owners. It preserves the secret, expiry, usage counters and future admission. The response includes the username and number of owners signalled. Telegram may reconnect immediately. Both endpoints inherit Telemt's private listener and bearer authentication, and the mutation respects its read-only setting.

## Use on RouterOS

Use the published image as the container's remote image and mount persistent storage at `/data`. Use the image's default entrypoint and command. Forward the public Telegram port to the container's veth address and allow the management port only from the dashboard's private network. The image includes HAProxy and its configuration.

Older Telemt binaries support counters and credential management. Native session disconnect requires the binary from image 1.1.0 or later.

## Upgrade an existing relay

Select a versioned release from the official Docker Hub repository for the router architecture. Preserve the private `/data` mount, including Telemt's users, gateway token and TLS configuration. If an older installation uses a custom ARM64 entrypoint and mounted binaries, stage a new container with the published image's default entrypoint. Check public Telegram connectivity, the management API and dashboard counters before moving traffic. [Telegram relay image tags](https://hub.docker.com/r/alimaster/mikrotik-telemt-usage/tags)
