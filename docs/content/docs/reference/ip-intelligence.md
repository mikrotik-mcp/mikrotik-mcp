---
title: "IP Intelligence"
description: "Host-side public IP metadata from local City and ASN databases, with full provider payloads and independent errors. No router I/O."
---

## Tools

- [Look Up Full IP Intelligence](#lookup_ip_intelligence)

## lookup_ip_intelligence

**Look Up Full IP Intelligence** · Risk: **read**

Look up a public IPv4 or IPv6 address locally using the City and ASN MMDB databases. Returns country, city, ASN organization and the available fields from each database. Private and non-public addresses are skipped.

| Parameter | Required | Definition                         |
| --------- | -------- | ---------------------------------- |
| `ip`      | Yes      | `{"type":"string","maxLength":64}` |
