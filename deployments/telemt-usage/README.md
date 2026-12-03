# Private Telemt usage metrics

The dashboard reads Telemt's per-user Prometheus counters over the existing private HTTPS management origin. The public Telegram listener keeps its existing address and port. The supplied HAProxy configuration authenticates `GET /metrics` and passes other requests to Telemt's administration API.

## RouterOS container layout

For the Bash, tini and stunnel container used with Telemt 3.5.17, install `start-mtproxy` as `/data/start-mtproxy-usage` and `haproxy.cfg` as `/data/usage-haproxy.cfg`. Mount the ARM64 HAProxy binary, musl loader and corresponding libraries read-only at `/opt/proxy-haproxy`. The start script expects `haproxy`, `ld-musl-aarch64.so.1` and `lib/` below that directory.

In the existing Telemt TOML configuration, set `server.metrics_listen` to `127.0.0.1:9092` and `server.api.listen` to `127.0.0.1:9093`. Enable per-user telemetry. Keep the existing private TLS terminator forwarding to `127.0.0.1:9091`, which HAProxy serves.

Use the container entrypoint `/bin/bash` with the command `/data/start-mtproxy-usage`. On startup the script reads the quoted single-line `auth_header = "Bearer …"` value from `[server.api]` and writes the match rule into its private runtime directory. Restart the wrapper when rotating this bearer. Other installations can use an existing authenticated reverse proxy to provide the same endpoint.

Verify that an unauthenticated metrics request is rejected, an authenticated GET returns the Telemt counters and an authenticated API request still succeeds. Then set `mtproxy.usageMetrics` to `true` for the device in the dashboard configuration. The dashboard records the managed username, upload, download, connection counters and sampled concurrency. Source IP labels and credential data are discarded.
