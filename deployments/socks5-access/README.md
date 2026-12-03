# Per-account SOCKS5 access

The home SOCKS5 container sends its native listener and its decrypted TLS connections to this loopback gate on TCP 1082. The gate accepts SOCKS5 username/password authentication, checks the account policy, and relays the original credentials to Dante on TCP 1081. Dante authenticates against User Manager through PAM/RADIUS and applies the destination ACLs. The gate leaves names case-sensitive, preserves their UTF-8 bytes, rejects control characters in usernames and rejects embedded NULs in credentials.

The application runs as UID/GID 65534. Its policy directory is mounted read-only at `/run/socks-access`. A regular `policy-v1` file enables the policy. An account is disabled when the directory contains `deny-` followed by the lowercase SHA-256 digest of its exact UTF-8 username. Removing the marker restores access. If the sentinel disappears or policy lookup fails, the gate denies access. A one-second timer rechecks active streams, including idle connections. Toggling a marker removes the affected user's sessions without restarting the proxy.

Run the tests and cross-compile from this directory.

```sh
go test -race ./...
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags '-s -w' -o /tmp/socks5-access .
```

Mount the binary, `start-socks`, `haproxy.cfg`, and `stunnel.conf` read-only under `/opt/socks5-access`. Keep the existing TLS material at `/run/socks-private/tls` and the existing HAProxy binary, loader and libraries at `/opt/socks-direct`. The startup command is `/bin/bash /opt/socks5-access/start-socks`. It copies the gate binary to a private runtime filesystem before execution so the deployment files can be uploaded with mode 0644. The proxy uses its existing external port and routes.

## Per-account traffic accounting

For durable counters, add a separate read-write mount at `/run/socks-usage`. Its RouterOS source is the configured `socks5.accessDirectory` with `-usage` appended. Keep the existing policy mount read-only. The entrypoint gives the unprivileged gate ownership of the dedicated accounting directory and its regular `usage-v1.json` snapshot. The dashboard reads this file over scoped SFTP after verifying the named container and the exact mount. Without the usage mount, the gate continues serving SOCKS5 and the dashboard reports the source as unavailable.

Each successful SOCKS5 TCP CONNECT increments the authenticated user's connection count. Upstream and downstream counters measure payload bytes forwarded after Dante accepts the destination. This counts concurrent Telegram transports separately. The snapshot also includes the number of open connections per user. It stores usernames and counters. Credentials, client IPs, destinations and payloads are excluded.

The gate writes a complete snapshot by atomic rename every five seconds while counters change, publishes an idle heartbeat every ten minutes, and attempts a final flush on graceful shutdown. The dashboard marks collection unavailable if the last publication is more than twenty minutes old or over five minutes ahead of its clock. A forced termination can lose the last unflushed interval. A restart resets the open-connection gauge and retains cumulative totals and the source epoch. A new empty volume starts a new epoch. Back up the snapshot together with its epoch when moving the service. In the dashboard the history begins when usage collection starts.
