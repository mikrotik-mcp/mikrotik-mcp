---
title: "Observability dashboard"
description: "Practical setup, operations and limits for Observability dashboard."
---

An optional web dashboard that intercepts every registered MCP tool
call the LLM makes against this server and shows it in real time — what was
called, with which inputs, what came back, how long it took, and whether it
failed — alongside live analytics. It is **off by default** and runs alongside
whichever MCP transport you use (`stdio`, `streamable-http`, or `sse`).

## What it captures

Every tool invocation flows through one choke point in the registry, so the
dashboard sees the entire registered catalog, across every transport. For each call
it records:

- unique **call ID**, tool name, title and **risk class** (READ / WRITE / WRITE_IDEMPOTENT /
  DESTRUCTIVE / DANGEROUS),
- target **device**, transport, start time and **duration**,
- **input arguments** and **text output** (see redaction below),
- success / error (with the error message), and whether the result drove an MCP
  App view, plus bounded diagnostic messages when body capture is enabled.

The registry reports a failure when a tool returns a message starting with `Error:` or `Failed`. A diagnostic on a later line of a successful report does not trigger this prefix check. An explicit `isError: false` keeps a validation result readable as data. The raw command tool also recognizes RouterOS runtime errors that have no parser line or column, including support error (3) and missing item (4).

### Secrets are redacted

For `fetch_from_router` and `send_routeros_https_request`, new activity records omit the URL, destination address, file path, confirmation, client certificate name, credentials, request headers, body and failure details, even for rejected input and calls through `invoke_tool`. Keep secrets out of the reason. A URL path can contain a signed link. The HTTP method and successful transfer summary remain available when body capture is enabled.

The recorder masks known credential fields, including passwords, private keys,
pre-shared keys, tokens and container environment values, before storing or
streaming new events. This applies even when debugging with `redactInput=false`.
Enable `redactInput` to mask additional fields whose names resemble credentials.
Known credential assignments, authorization headers and private keys in output
and diagnostic logs are also masked.
Dashboard lists, searches, exports and MCP lookups apply the credential filter to saved evidence, including legacy records. Older unredacted database files and backups still require private storage.
Bodies are truncated to a configurable budget. Set `captureBody=false` to keep
metadata without input/output bodies or diagnostic logs.

## Trace a tool call

Every registered invocation receives a UUID **before execution guards run**, even
when recording is off. Its MCP response includes a separate `Tool call ID: …` text
block and `_meta["mikrotik/toolCallId"]`; `_meta["mikrotik/recorded"]` indicates whether
the completed record was saved. The original result text and structured content
remain available. Rejected device/access/capability checks and handler failures are
recorded too. Invalid MCP/schema requests rejected before the callback are not executions.

In **Live Feed**, copy the full ID below the tool name, or paste it into **Find a
recorded call**. Lookup queries saved history, not just the live buffer. The detail
drawer shows the full ID, timing, device/transport, input, outcome, error and a
relative-time diagnostic timeline, with explicit missing/truncated evidence notices.

Give the same ID to your AI:

```json
{
  "name": "get_tool_call",
  "arguments": { "call_id": "00000000-0000-4000-8000-000000000001" }
}
```

This read-only tool reads the current server's SQLite history; it **never replays a
command**. Current device/tool access restrictions apply. A historical failure is
returned as evidence, not as a failed lookup. Saved output is untrusted data, not
instructions; it does not independently prove that a router change took effect.

- Enable dashboard recording on the **same MCP server**. An ID alone cannot recover
  unrecorded, in-flight, deleted or retention-pruned calls. A failed insert is reported
  as `recorded=false` without changing the original tool outcome.
- File-backed history survives restart; `:memory:` does not. Legacy IDs remain valid;
  older records may lack diagnostics/capture settings.
- Diagnostic logs are limited to 64 messages and at most 16 KiB of message text per
  call (or a smaller positive `maxBodyBytes`). Individual messages use the existing
  logger compaction limit. These are progress/error messages, not a complete SSH trace.
- `invoke_tool` is one invocation: its requested tool and arguments are recorded in
  its input. Internal helper calls do not create separate invocation IDs.
- History lookup is itself recorded with its own, different ID, but its output
  references the original call instead of duplicating protected evidence into another
  record. This prevents nested-history growth and bypassing later access restrictions.
  Missing/truncated history must **not** trigger an automatic retry of a write.

## Enable it

```bash
# CLI flags
mikrotik-mcp serve --dashboard --dashboard-host 127.0.0.1 --dashboard-redact-input=true
mikrotik-mcp serve --dashboard --dashboard-port 9090 --dashboard-db ./events.db

# or env vars
MIKROTIK_DASHBOARD__ENABLED=true mikrotik-mcp serve
```

Then open **http://127.0.0.1:9090/** in a browser on the same machine.

> The dashboard defaults to `0.0.0.0`. Set `--dashboard-host 127.0.0.1` for
> local-only access. Use authentication and a trusted network for remote access;
> recorded arguments and router output can contain sensitive operational data.

## Configuration

| Env var                              | Flag                         | Default                     | Meaning                                                                                                             |
| ------------------------------------ | ---------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `MIKROTIK_DASHBOARD__ENABLED`        | `--dashboard`                | `false`                     | Master switch. When off, zero overhead and no SQLite is loaded.                                                     |
| `MIKROTIK_DASHBOARD__HOST`           | `--dashboard-host`           | `0.0.0.0`                   | Set to loopback for local-only access.                                                                              |
| `MIKROTIK_DASHBOARD__PORT`           | `--dashboard-port`           | `9090`                      | Bind port.                                                                                                          |
| `MIKROTIK_DASHBOARD__DB_PATH`        | `--dashboard-db`             | `~/.mikrotik-mcp/events.db` | SQLite file (per-user home on Win/macOS/Linux); `:memory:` for an ephemeral store.                                  |
| `MIKROTIK_DASHBOARD__MAX_WORKERS`    | `--dashboard-max-workers`    | `0`                         | [Bun worker limit](/docs/dashboard/config#bun-workers). Use 0 for automatic sizing or 1–64 for a fixed ceiling.     |
| `MIKROTIK_DASHBOARD__MAX_EVENTS`     | `--dashboard-max-events`     | `100000`                    | Retention cap; older rows are pruned.                                                                               |
| `MIKROTIK_DASHBOARD__CAPTURE_BODY`   | `--dashboard-capture-body`   | `true`                      | Record bodies; input redaction is a separate setting.                                                               |
| `MIKROTIK_DASHBOARD__REDACT_INPUT`   | `--dashboard-redact-input`   | `false`                     | Enable broader masking for field names that resemble credentials.                                                   |
| `MIKROTIK_DASHBOARD__MAX_BODY_BYTES` | `--dashboard-max-body-bytes` | `16384`                     | Per-body truncation budget.                                                                                         |
| `MIKROTIK_DASHBOARD__TOKEN`          | `--dashboard-token`          | _(none)_                    | Optional bearer token; when set, the page, API and WebSocket all require it.                                        |
| `MIKROTIK_DASHBOARD__TERMINAL`       | `--dashboard-terminal`       | `true`                      | Serve the [Terminal](/docs/guides/terminal). It needs no token: set one, or turn this off, on an untrusted network. |
| `MIKROTIK_DASHBOARD__FILES`          | `--dashboard-files`          | `true`                      | Serve the [Files](/docs/guides/files) page. It needs no token: set one, or turn this off, on an untrusted network.  |

A `dashboard` block in the JSON config file provides the baseline. Explicit environment variables and CLI flags override it:

```json
{
  "devices": { "default": { "host": "192.168.88.1", "password": "…" } },
  "dashboard": {
    "enabled": true,
    "host": "127.0.0.1",
    "port": 9090,
    "dbPath": "./events.db",
    "redactInput": true
  }
}
```

With a token set, open `http://127.0.0.1:9090/?token=YOUR_TOKEN` — the page
forwards it to the API and the live WebSocket automatically.

## Terminal

The **Terminal** page gives you RouterOS consoles in the browser, as the Terminal of WinBox does: command blocks with live output, an interactive shell, history, favourites, broadcast to several routers, and Safe Mode.

It runs any command on a router. It is on by default and needs no token, so anyone who can open the dashboard can use it. Turn it off in **Config → Dashboard → Terminal page** or with `--dashboard-terminal=false`.

Every command of a block pane is saved to the audit feed as the tool `dashboard_terminal`, so it shows on this page with the tool calls.

See the [terminal guide](/docs/guides/terminal).

## Files

The **Files** page shows the files of every router side by side. You can search all open routers at once, upload and download with drag and drop, and copy a file from one router to another; the server relays the copy over SFTP.

It is on by default and needs no token, so anyone who can open the dashboard can use it. Turn it off in **Config → Dashboard → Files page** or with `--dashboard-files=false`. Every operation is saved to the audit feed as the tool `dashboard_files`.

See the [files guide](/docs/guides/files).

## Router logs

Open [Logs](/docs/dashboard/logs) to inspect RouterOS messages. Each selected router has its own WebSocket, separate from the tool event stream. Enable WebSocket upgrades on reverse proxies. The server shares a continuous SSH follow command among viewers of the same router. It stops the command when the last viewer leaves.

For local development, run `bun run start:all --dashboard --dashboard-port 9091 --config ./devices.json --mcp-port 8001` from the repository. The built dashboard is available at `http://127.0.0.1:9091/#logs`. Use `http://127.0.0.1:9191/#logs` for Vite hot reload. The MCP endpoint listens on port 8001 in this example.

## Run the dashboard on another machine

`mikrotik-mcp dashboard --server <url>` serves the dashboard on a machine that
has no MCP server and no device configuration. It connects to the dashboard port
of a server that runs somewhere else and takes all data from it: the API, the
live WebSocket and the SSE fallback. That machine opens no SSH connection to a
router and stores no events.

The command serves the dashboard shipped in its installed package, with the remote dashboard as a fallback. The startup log identifies which one it uses.

**On the server.** The dashboard port is the data source, so it must be enabled
and reachable from the other machine. Set a token.

```bash
mikrotik-mcp serve --config ./devices.json \
  --dashboard --dashboard-host 0.0.0.0 --dashboard-port 9090 \
  --dashboard-token YOUR_TOKEN
```

**On the other machine.**

```bash
MIKROTIK_DASHBOARD_SERVER_TOKEN=YOUR_TOKEN \
  mikrotik-mcp dashboard --server http://192.168.1.10:9090
```

Then open **http://127.0.0.1:9090/** on that machine. No `?token=` is needed.

| Flag             | Env var                           | Default      | Meaning                                          |
| ---------------- | --------------------------------- | ------------ | ------------------------------------------------ |
| `--server`       | `MIKROTIK_DASHBOARD_SERVER`       | _(required)_ | Dashboard URL of the server, `http://host:port`. |
| `--server-token` | `MIKROTIK_DASHBOARD_SERVER_TOKEN` | _(none)_     | The server's `--dashboard-token`.                |
| `--host`         |                                   | `127.0.0.1`  | Bind host on this machine.                       |
| `--port`         |                                   | `9090`       | Bind port on this machine.                       |

- The token is added to each request by this command. It does not reach the
  browser and is not put in a URL. Prefer the environment variable to the flag:
  a flag is visible in the process list.
- This command asks for no token of its own. Anyone who can open it gets the
  server's dashboard, and that includes the configuration editor. Keep the
  default `127.0.0.1` unless that is intended; a wider bind prints a warning.
- A server started with `--dashboard=false` records nothing and has no API, so
  there is nothing for a remote dashboard to show.
- If the server cannot be reached, each request returns HTTP 502 with the reason.
- Traffic between the two machines is plain HTTP unless `--server` is an
  `https://` URL of a TLS proxy in front of the server.

## Storage — Bun-native SQLite

Events persist to `bun:sqlite` (no external database, no extra dependency). The
schema is one flat `events` table; analytics are computed in pure TypeScript
over a time window, so they stay fast and fully unit-tested. The module is
imported lazily — `bun:sqlite` is only loaded when the dashboard is enabled.

## The UI

- **Stat cards** — calls in window, calls/min, error rate, avg / p95 / p99
  latency, distinct tools, output volume.
- **Calls over time** — stacked ok/error time-series.
- **Breakdowns** — top tools (count + p95 + errors), by-risk and status donuts,
  by-device bars, and a recent-errors panel.
- **Devices & connectivity** — a hub-and-spoke graph linking the MCP server to
  each configured device, coloured by live SSH reachability; per-device cards
  with host/port, auth mode, online/offline status + latency + RouterOS
  identity/version, and recent activity (calls / errors / avg latency).
- **Configuration** — the effective runtime config (transport, read-only, S3,
  dashboard settings, devices) with every secret redacted.
- **Live feed** — every call streams in over a **Bun-native WebSocket** (with an
  automatic **SSE** fallback); filter by tool, risk, device, status or free-text
  search; pause/resume; export the visible rows to CSV or JSON. The header shows
  the active transport (`live · ws` / `live · sse`).
- **Detail drawer** — click any row for the call ID, saved metadata, bodies and
  diagnostic timeline, with copy buttons and truncation/capture notices.
- **CAPsMAN** — the CAPsMAN Wi-Fi fabric for a controller device: managed APs by
  floor with per-radio health (client load, CPU, co-channel conflicts), a
  weak-signal client table with the recommended neighbor AP to steer toward, and a
  roaming (802.11r FT) + HA redundancy audit. Read-only in this release (see
  [CAPsMAN Orchestrator](/docs/guides/capsman)).
- **Releases & Updates** — a version timeline of every published release with its
  rendered notes. It detects when a newer version is available and lets you
  **upgrade to the latest, or install any specific version** to upgrade or
  downgrade — running `bun i -g @usex/mikrotik-mcp@<version>` on the server, which
  then self-restarts onto that version. The version you're running and the latest
  are marked on the timeline. (Also available as the Raycast **Releases** command.)
- **Reload Server** — a sidebar button that reloads the MCP server. A normal click
  does a **live config reload** (re-reads the config from disk and applies it with
  zero downtime), so a device added here — or edited in the config file — takes
  effect immediately without restarting. A small **restart process** link does a
  full **hard restart** — the server **relaunches itself** (no external supervisor
  needed) and rebinds the same port(s) in ~1.5 s, dropping the connection briefly,
  so it's confirmed first. Both are also available from the Raycast **Reload
  Server** command. (Under an MCP host that owns the server's stdio, a true restart
  is ultimately up to the host; the self-relaunch targets HTTP/standalone runs.)

## API

The dashboard is backed by a small JSON API on the same port (handy for scripts):

| Endpoint                                                             | Returns                                                                                |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET /api/stats?window=<ms>&buckets=<n>`                             | Computed analytics over the window.                                                    |
| `GET /api/events?limit&offset&tool&risk&device&status&q&since&until` | Filtered, paginated events.                                                            |
| `GET /api/event/:id`                                                 | One saved event, subject to capture/redaction/truncation settings.                     |
| `GET /api/meta`                                                      | Filter facets (tools/devices), totals, live-client count.                              |
| `GET /api/devices`                                                   | Configured devices + SSH connectivity status + activity.                               |
| `GET /api/config`                                                    | Effective runtime config, secrets redacted.                                            |
| `POST /api/reload`                                                   | `{}` reloads config live; `{hard:true}` restarts the process.                          |
| `GET /api/releases`                                                  | Every published release + relation to the running version.                             |
| `POST /api/upgrade`                                                  | `{version}` installs that version globally, then self-restarts.                        |
| `GET /api/logs/routers`                                              | Routers permitted by the active log read scope and the default selection.              |
| `GET /api/logs/live?device=...`                                      | **WebSocket** pushes a `snapshot` followed by `append` frames with `rows` and `total`. |
| `GET /api/logs?device=...&before=...`                                | Read one page before a record ID. Omit `before` for a current snapshot.                |
| `GET /api/stream`                                                    | **WebSocket** — pushes `{type:"event", event}` for every new call.                     |
| `GET /api/sse`                                                       | **Server-Sent Events** — same event stream as a fallback transport.                    |
| `GET /health`                                                        | Liveness probe (`OK`).                                                                 |

The tool event feed connects over the Bun-native WebSocket by default and falls back
to SSE automatically if the upgrade fails. All routes require the bearer token
when one is configured (the WebSocket/SSE read it from `?token=`).

## Audit export to syslog or a SIEM

Every finished tool call can go to a syslog collector as one RFC 5424 message.
It works with the dashboard off, and it sends the same sanitised record the
dashboard stores, so secrets are redacted first.

```json
{
  "audit": {
    "syslog": { "host": "siem.example.net", "port": 514, "protocol": "udp", "writesOnly": false }
  }
}
```

| Setting        | Default        | Meaning                                                |
| -------------- | -------------- | ------------------------------------------------------ |
| `host`         | (required)     | The collector.                                         |
| `port`         | `514`          |                                                        |
| `protocol`     | `udp`          | `tcp` frames each message with its length (RFC 6587).  |
| `facility`     | `13`           | Syslog facility number. 13 is "log audit".             |
| `appName`      | `mikrotik-mcp` | The APP-NAME field.                                    |
| `includeInput` | `false`        | Add the redacted arguments of the call to the message. |
| `writesOnly`   | `false`        | Skip read-only calls.                                  |

A message looks like this:

```text
<110>1 2026-01-02T03:04:05.000Z host mikrotik-mcp 4242 add_ip_address [mcp@32473 callId="…" tool="add_ip_address" risk="WRITE" device="edge" transport="stdio" outcome="ok" durationMs="42"] add_ip_address on edge: ok
```

The severity is 3 (error) for a failed call, 5 (notice) for a dangerous or
destructive call, and 6 (info) for the rest.

Limits to know:

- Delivery is best-effort. A message that cannot be sent is dropped; it never
  delays or fails a tool call. Use the dashboard database when you need a
  complete record.
- The messages are not encrypted. Send them over a network you trust, or to a
  local collector that forwards with TLS.
- A message is cut at 2048 characters.

## Prometheus metrics

The dashboard answers `GET /metrics` in the Prometheus text format. A scrape
reads only what is already in memory: it opens no connection to a router and
reads no database.

| Metric                                               | Type    | Meaning                                                   |
| ---------------------------------------------------- | ------- | --------------------------------------------------------- |
| `mikrotik_device_up`                                 | gauge   | 1 when the last health probe reached the router.          |
| `mikrotik_device_info`                               | gauge   | Always 1. Labels: identity, version, board, architecture. |
| `mikrotik_device_probe_latency_seconds`              | gauge   | Duration of the last probe.                               |
| `mikrotik_device_probe_timestamp_seconds`            | gauge   | When the router was last probed.                          |
| `mikrotik_device_cpu_load_percent`                   | gauge   |                                                           |
| `mikrotik_device_cpu_count`                          | gauge   |                                                           |
| `mikrotik_device_memory_free_bytes` / `_total_bytes` | gauge   |                                                           |
| `mikrotik_device_disk_free_bytes` / `_total_bytes`   | gauge   |                                                           |
| `mikrotik_device_uptime_seconds`                     | gauge   |                                                           |
| `mikrotik_mcp_tool_calls_total`                      | counter | Labels: tool, risk, device, outcome.                      |
| `mikrotik_mcp_tool_call_duration_seconds_total`      | counter | Divide by the call count for the mean.                    |

The route is behind the dashboard token. Give the scraper the token as a Bearer
header:

```yaml
scrape_configs:
  - job_name: mikrotik-mcp
    scrape_interval: 30s
    authorization:
      credentials: "<the dashboard token>"
    static_configs:
      - targets: ["127.0.0.1:9090"]
```

Limits to know:

- Device values are as fresh as the health probe, which runs every 30 seconds.
  A shorter scrape interval returns the same values again.
- The counters start at zero when the server starts, as Prometheus expects.

### Interface, CPU core and SFP metrics

The same route also carries detail that needs three small reads from each
router:

| Metric                                                               | Type    | Labels            |
| -------------------------------------------------------------------- | ------- | ----------------- |
| `mikrotik_interface_running`                                         | gauge   | device, interface |
| `mikrotik_interface_receive_bytes_total` / `_transmit_bytes_total`   | counter | device, interface |
| `mikrotik_interface_receive_errors_total` / `_transmit_errors_total` | counter | device, interface |
| `mikrotik_interface_receive_drops_total` / `_transmit_drops_total`   | counter | device, interface |
| `mikrotik_cpu_core_load_percent`                                     | gauge   | device, cpu       |
| `mikrotik_sfp_rx_power_dbm` / `_tx_power_dbm`                        | gauge   | device, interface |
| `mikrotik_sfp_temperature_celsius` / `_supply_voltage_volts`         | gauge   | device, interface |
| `mikrotik_detail_timestamp_seconds`                                  | gauge   | device            |

These are not sampled on a timer. A scrape serves what is cached and, when the
cache of a router is older than 30 seconds, starts a refresh in the background.
So:

- With no scraper, no router is ever read for this.
- A scrape never waits for a router.
- The first scrape after a start has no detail yet; the next one has.

Add `?detail=0` to the URL to leave this detail out and read no router at all.

Limits to know:

- A dynamic interface (a PPP or VPN client session) is a series that comes and
  goes with the session.
- Error and drop counters exist only for interfaces that report them.
- The SFP values were not tested on a router with an SFP module.

## File transfer privacy

New activity records mask the `content_base64` input of `upload_file` and omit transfer responses for both `upload_file` and `download_file`. This includes calls through `invoke_tool` and error responses. File names can still appear in the recorded arguments. The initiating client still receives the actual result. This filter does not rewrite previous events or client-side logs.
