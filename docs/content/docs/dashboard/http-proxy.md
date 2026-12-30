---
title: "HTTP Proxy"
description: "Check proxy traffic, listener settings and access rule order."
---

![HTTP Proxy dashboard with synthetic lab data](/screenshots/http-proxy.jpg)

Select the router and choose a time range. Check the share of the range observed before comparing requests, bytes and connected clients. A missing reading is a gap in evidence.

Review **Listener** and the ordered access rules together. Reading the settings and changing them have separate permissions. Look for an earlier matching rule before inserting a new one. Check the intended source and destination and confirm the resulting order after any change.

## Data usage

Choose **Daily** or **Monthly** for calendar totals in the MCP server’s time zone. The dashboard keeps per-router daily totals and the last counters in `web-proxy.db` beside the events database. Persist this directory across container replacements. The seven-day cleanup only removes raw chart samples. On upgrade, retained samples supply download history. Earlier uploads cannot be reconstructed from the monitor.

Download measures bytes sent to clients. Both lines in **Proxy traffic** describe the download path. Upload measures outbound TCP traffic, including headers and acknowledgements. It requires a dedicated IPv4 proxy source and enabled, valid, non-passthrough output mangle rules that mark routing for TCP from that exact address. Their comments must contain `Proxy` or `proxy`. Sharing the source with other services can overcount upload. The dashboard reads existing rules and never changes them.

A dash means no upload measurement. An asterisk marks incomplete observations. The first reading establishes a baseline. Each reset starts a new counter interval without clearing prior totals. Traffic between the last reading and a restart cannot be recovered. Normal intervals spanning midnight are split proportionally. After longer gaps, recovered increments are attributed to the day of the next reading.
