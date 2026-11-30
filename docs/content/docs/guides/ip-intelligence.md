---
title: "IP Intelligence"
description: "Practical setup, operations and limits for IP Intelligence."
---

Look up an explicit IPv4 or IPv6 address from **Diagnostics → IP Intelligence**
(`#ip-intelligence`) or the MCP tool `lookup_ip_intelligence`:

```json
{ "ip": "1.1.1.1" }
```

The tool is host-only and read-only, with `openWorldHint: false`. It does not need
a device selector or execute RouterOS commands. Enable the **IP Intelligence**
module if your module allowlist excludes it, and reconnect the MCP client after
updating the running server so its catalog includes the new tool.

## Local databases

The MCP host queries City and ASN MMDB files with the maxmind library. Full matching records appear under `providers.city.data` and `providers.asn.data`. Lookups accept public IPv4 and IPv6 literals and stay on the host.

At startup and daily at 03:00 UTC, the server checks the files in `assets/iplocation` on this repository's GitHub master branch. Changed downloads are checked against their Git blob hashes and opened before replacing the cached files in `~/.mikrotik-mcp/iplocation`. A failed update leaves previously loaded records available. Source checkouts can use the Git copies offline. npm installations need network access for the first download.

Complete reports are cached for five minutes and partial reports for thirty seconds. Geolocation is approximate.

The dashboard endpoint is `POST /api/ip-intelligence` with the same JSON body.
Normal dashboard token authentication applies; cross-origin submissions are
rejected. This full-response lookup is separate from the compact cached ASN
badges used on device and routing pages.
