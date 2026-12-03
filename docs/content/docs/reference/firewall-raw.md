---
title: "Firewall — IPv4 Raw"
description: "Inspect IPv4 raw firewall rules before connection tracking (`/ip firewall raw`)."
---

## Tools

- [List IPv4 Firewall Raw Rules](#list_raw_rules)

## list_raw_rules

**List IPv4 Firewall Raw Rules** · Risk: **read**

List IPv4 /ip firewall raw rules in evaluation order. Inspect a prerouting drop or notrack before connection tracking and NAT. For IPv6 use list_ipv6_raw_rules. Use get_firewall_rule_counters for stable IDs and byte/packet counters.

| Parameter      | Required | Definition                                                         |
| -------------- | -------- | ------------------------------------------------------------------ |
| `chain_filter` | No       | Exact chain, e.g. prerouting or a custom chain `{"type":"string"}` |
