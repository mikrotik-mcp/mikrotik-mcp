---
title: "GMP"
description: "Group Management Protocol (IGMP/MLD) interfaces and memberships (`/routing gmp`)."
---

## Tools

- [List GMP Interfaces](#list_gmp_interfaces)
- [List GMP Group Memberships](#list_gmp_group_memberships)

## list_gmp_interfaces

**List GMP Interfaces** · Risk: **read**

Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.

No tool-specific parameters.

## list_gmp_group_memberships

**List GMP Group Memberships** · Risk: **read**

Lists GMP group membership records (`/routing gmp group`) — returns the multicast groups currently joined per interface as learned from downstream IGMP (IPv4) or MLD (IPv6) reports; the source of truth for which segments want which groups, used by PIM-SM and IGMP-proxy for forwarding decisions. For per-interface querier role and timer state use list_gmp_interfaces. Accepts optional filters: interface_filter (exact interface name) and group_filter (regex match on multicast group address). Read-only; requires RouterOS v7 with the routing/multicast package.

| Parameter          | Required | Definition                                                     |
| ------------------ | -------- | -------------------------------------------------------------- |
| `interface_filter` | No       | Show only memberships on this interface `{"type":"string"}`    |
| `group_filter`     | No       | Regex match on the multicast group address `{"type":"string"}` |
