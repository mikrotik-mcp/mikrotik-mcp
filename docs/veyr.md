# Veyr live protocol integration

Veyr is off by default. This server supplies completed protocol observations.
Veyr owns inference, model calibration, review and policy. Nothing in this
pipeline changes a router or enforces a decision.

```mermaid
flowchart LR
  IPFIX[Traffic Flow v9 or IPFIX] --> D[Exporter and domain decoder]
  D --> C[Partial coverage and reverse tuple candidates]
  Z[Trusted Zeek JSONL] --> S[Device and sensor domain]
  S --> W[Watermark and causal history]
  W --> V[Validated protocol-v1]
  V --> Q[Bounded per-router queue]
  Q --> M[MCP single or batch]
  Q --> H[Authenticated HTTP and SSE]
  C --> U[Dashboard Flows]
  Q --> U
  M --> F[Veyr feed adapter]
  H --> F
  F --> A[Five external ONNX profiles]
```

## Source prerequisites

Raw router logs describe individual events. Management and firewall rule
findings, interface counters, Network Lab samples and connection tracking
snapshots cannot prove completed Zeek semantics. They remain available through
their existing tools. This integration does not poll them in the background.

A raw flow can be unidirectional, sampled, NAT-translated, incomplete or split
by the active timeout. FastTrack and switch hardware can hide traffic. A
configured exporter address, wire version and observation domain must identify
one device. Ambiguous or unknown senders are counted separately inside the
coverage collector. UDP source identity alone cannot authenticate a router.
The post-storage collector subscription pairs overlapping reverse five-tuples
within one mapping for diagnostics only. It retains at most 2,048 unmatched
tuples per mapping for 60 seconds with lazy expiration. Review sequence gaps,
reordering, stale templates, exporter resets and changing addresses before
trusting any assignment. Never reuse a mapping across routers behind NAT.
The existing decoder cannot prove IPFIX loss or distinguish all reboot cases.

The model input path requires **completed, oriented, unsampled TCP or UDP
connections**. Dedicate one trusted segment and one file to each sensor. Use
an existing bidirectional tap with both directions on the same side of NAT.
Verify clock sync, asymmetric routing, drops, VLAN and offload visibility out
of band. Never merge sensors or concatenate partial export intervals. A
configured sensor is an operator assertion of coverage. Silent omissions,
identity spoofing by a local writer and clock drift cannot be detected from
a connection file alone.

## Configuration and deployment

Merge this block into a private config with an existing device named lab.
The example addresses are reserved for documentation.

```json
{
  "veyr": {
    "enabled": true,
    "sensors": [{ "device": "lab", "domain": "lan1" }],
    "exporters": [{ "device": "lab", "address": "192.0.2.1", "version": 10, "domain": 0 }],
    "watermarkMs": 3000,
    "queueSize": 1024,
    "historySize": 100000,
    "evidenceTtlMs": 30000,
    "streamClients": 8
  }
}
```

Exporter mappings are optional and do not start a UDP collector. Use the
existing Flows controls only if collection is authorized. Reconfigure mappings
after a NAT, address or domain change. The config editor exposes scalar settings.
Save mappings in the file. Reloading configuration discards all queue state.

Create a private directory with mode 0700 under the service account. Append
one JSON object per line to ~/.mikrotik-mcp/veyr/lan1.jsonl. Use a regular
file, mode 0600, under the exclusive control of a trusted local writer.
Symlinks and group/world writable files are refused. Configure a Zeek sidecar
to output JSON connections and forward only these fields from a verified,
complete feed. For an existing authorized JSON conn.log the following extracts
metadata, excluding all application strings.

```sh
umask 077
mkdir -p "$HOME/.mikrotik-mcp/veyr"
tail -n 0 -F "$ZEEK_CONN_JSON" | jq --unbuffered -c '
  select(.proto == "tcp" or .proto == "udp") |
  {uid,ts,duration,"id.orig_h","id.orig_p","id.resp_h","id.resp_p",
   proto,conn_state,orig_pkts,resp_pkts,orig_ip_bytes,resp_ip_bytes,
   missed_bytes,history} | with_entries(select(.value != null))
' >> "$HOME/.mikrotik-mcp/veyr/lan1.jsonl"
```

This example writes private metadata. Protect and rotate the file separately.
Keep it outside Git. A local sidecar must signal capture gaps by replacing the
file and starting a new complete segment. The reader polls every 200 ms and
reopens on each pass. Rotation, truncation, unavailable files, malformed lines,
missing counters, missed bytes, late records, future timestamps or capacity
faults reset history. Recovery requires 601 seconds of event-time coverage.
No heartbeat proves uninterrupted capture during silence. Provision sufficient
history for the peak rate times 601 seconds. Size the watermark above the
observed completion-to-log delay, including Zeek inactivity timeouts. If delay
exceeds the 60 s setting limit, use a lower-latency completed metadata source
or treat the feed as unsupported. Never substitute arrival time. Retain at
most a small recent segment for restart. Files replay from byte zero, and
backlogs above 16,384 pending rows can prevent warm-up. Old rows beyond 750 s
are rejected. A restart can redeliver the same stable IDs.

Docker uses the bun account. Mount the directory read-only at
/home/bun/.mikrotik-mcp/veyr and provide a protected configuration file.
Use the same loopback network namespace for the MCP server and Veyr.
Publishing a container port does not expose a loopback-only listener.
No additional model runtime or Python package is required by the server.

## Feature contract

[Machine-readable manifest](../schemas/veyr-protocol.json) contains the live
schema, ordered fields, codes, fingerprint and per-backend capability matrix.
Zod also enforces cross-field invariants that JSON Schema does not represent.
The Veyr adapter checks the exact alias and hashes it internally. Direct
Pydantic validation outside that adapter requires an ID of 1–64 ASCII letters,
digits, underscores or hyphens. Keep spaces intact on the wire.

All windows are exact, inclusive on the left and exclusive on the right, using
ceil(ts × 1000 + duration × 1000) in UTC milliseconds. A later completion
commits the previous equal-time group. State is private to the sensor domain.

| Position | Fields in order                                   | Meaning                                                                                                 |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1–4      | protocol, resp_p, orig_ip_bytes, resp_ip_bytes    | TCP 6 or UDP 17, oriented destination port, directional IP bytes                                        |
| 5–6      | src_2s, src_gap_ms                                | Prior source count and last positive gap capped at 601000, also the missing sentinel                    |
| 7–8      | orig_pkts, resp_pkts                              | Observed directional packets, including verified zero                                                   |
| 9–10     | service_60s, state_code                           | Source, protocol and destination port count. Zeek state index from the manifest                         |
| 11–14    | src_60s, destinations_60s, ports_60s, failed_60s  | Source total, distinct destination IPs, distinct destination ports and failures in states 1, 4, 9 or 10 |
| 15–17    | proto_2s, proto_60s, proto_600s                   | Prior source connections using this protocol                                                            |
| 18–20    | unanswered_60s, proto_peers_60s, peer_repeats_60s | Same source and protocol with zero reply packets, distinct peers and count to the current peer          |
| 21–22    | inbound_sources_60s, same_service_600s            | Distinct sources to destination, protocol and port. Long service count using the key from field 9       |
| 23–25    | handshake, payload_seen, retransmission           | Unavailable trace 0, observed absence 1, S/D/T or t present 2, h/d take precedence as 3                 |
| 26       | response_seen                                     | Integer 1 exactly when resp_pkts is positive                                                            |

## Delivery and security

Use Streamable HTTP with loopback host, configured MCP JWT authentication and
a short-lived bearer. Give Veyr the matching VEYR_MCP_TOKEN_8000 environment
variable when using port 8000. The dashboard listener requires a loopback binding and a local client.
Set `MIKROTIK_VEYR_TOKEN_FILE` in the server environment to the absolute path
of a private file containing a random bearer (32–4096 printable ASCII characters
without spaces, 4096 bytes maximum including the final newline). Use mode
`0600` on Unix. For the Veyr client on port 9090, use
`~/.config/veyr/dashboard-9090.token` and set `VEYR_DASHBOARD_9090=1` on the client.
Restart both processes after rotation.

This bearer authorizes `/api/veyr/` including raw evidence independently of
dashboard sign-in. Send it only in the Authorization header. An invalid or
unreadable file disables the Veyr routes. Only when the variable is unset
does the listener use the legacy dashboard token. The MCP evidence endpoint
still requires an admin JWT. Evidence access is audited through the existing recorder.
Raw IPs stay out of feature vectors. TTL applies to retrievable evidence.
Private source keys remain in history for feature engineering and in the
operator-managed source file. Do not export those files, tokens or logs.

| MCP read tool                 | HTTP GET under /api/veyr         | Purpose                                                                                      |
| ----------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------- |
| veyr_next_observation         | —                                | Pinned even in core discovery. Pass device. Empty results raise NO_OBSERVATION_AVAILABLE     |
| veyr_get_observations         | observations                     | Up to 100 requests per page                                                                  |
| veyr_get_health               | health, devices                  | Device readiness, queue, warm-up, error and source counters                                  |
| veyr_get_capabilities         | capabilities                     | Backend matrix and actual configured sources                                                 |
| veyr_get_stats                | stats                            | Retained sample over window_ms up to 120000, distinct endpoints limited to retained evidence |
| veyr_get_feature_schema       | schema                           | Ordered contract                                                                             |
| veyr_get_device_coverage      | health                           | Partial exporter and reverse tuple diagnostics                                               |
| veyr_get_observation_evidence | observations/{event_id}/evidence | MCP returns redacted metadata. Authorized HTTP returns source_ip and destination_ip          |
| veyr_validate_observation     | —                                | Check request against the live subset without insertion                                      |
| —                             | stream                           | SSE observations, gaps and 15 s comment heartbeats                                           |

Every route except devices needs the exact device. Cursor is exclusive.
Use independent consumer_id values, persist the last processed event ID and
send cursor or Last-Event-ID after reconnect. Explicit cursors take priority.
MCP single defaults to the dashboard consumer. Batch supports since_ms,
max_age_ms up to 120000, feature_version and limit. At most 128 consumer
positions per device survive until reload. Overflow retires the oldest entry.
A gap requires resynchronization from the retained page. Lost counts are
omitted if the cursor is too old to quantify. SSE clients must checkpoint
their own IDs. A stalled stream closes after 60 s without writable space.
HTTP routes share a 200 requests/s limit and the configured stream limit.
Do not infer negative findings from empty or partial telemetry.

```sh
export BASE=http://127.0.0.1:8000/api/veyr
curl -fsS -H "Authorization: Bearer $VEYR_MCP_TOKEN_8000" "$BASE/health?device=lab"
curl -N -H "Authorization: Bearer $VEYR_MCP_TOKEN_8000" "$BASE/stream?device=lab&consumer_id=review"
```

```ts
const url = new URL("http://127.0.0.1:8000/api/veyr/observations?device=lab&limit=32");
const headers = { Authorization: `Bearer ${process.env.VEYR_MCP_TOKEN_8000}` };
const response = await fetch(url, { headers });
if (!response.ok) throw new Error(String(response.status));
const page = await response.json();
for (const item of page.observations) console.info(item.observation.event_id);
```

## Reproduction

The Python consumer in scripts/veyr/check.py uses the local model API, real
Streamable HTTP, authenticated evidence and the Veyr dashboard consumer.
The harness uses a temporary HOME, generated credentials, loopback dummy
devices and ports 19880 and 19881. It never writes to the live feed.
Use a checkout containing dashboard/feed.py with its Python dependencies
installed in .venv and all five local protocol bundles.

```sh
bun run test:types && bun run test && bun run lint
bun run build
VEYR_ROOT=/path/to/veyr sh scripts/veyr/check.sh
bun scripts/veyr/bench.ts
```

Set PLAYWRIGHT_CHROMIUM to a Chromium executable for the optional browser
smoke test with uv and Playwright. LAB_SCREENSHOT selects the output file.
On a five-second synthetic run per rate with two alternating histories,
100, 1000 and 10000 requested events/s yielded 100, 1002 and 10018 events/s.
Single extraction p99 was 0.11533, 0.04212 and 0.02550 ms respectively.
Process CPU was 2%, 3% and 6% of one core and RSS was 18, 19 and 22 MiB.
These are short low-cardinality microbenchmarks. They exclude capture,
completion delay, file ingestion, watermark, transport and inference.
A synthetic decision verifies compatibility only. Measure loss, queue
residence and sustained memory on each real deployment before relying on it.
