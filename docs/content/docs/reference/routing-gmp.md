---
title: "GMP"
description: "Group Management Protocol (IGMP/MLD) interfaces and memberships (`/routing gmp`)."
---

## Tools

- [List GMP Interfaces](#list_gmp_interfaces)
- [List GMP Group Memberships](#list_gmp_group_memberships)
- [List configured GMP receivers](#list_gmp_entries)

## list_gmp_interfaces

**List GMP Interfaces** · Risk: **read**

Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.

No tool-specific parameters.

## list_gmp_group_memberships

**List GMP Group Memberships** · Risk: **read**

Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.

| Parameter          | Required | Definition                                                     |
| ------------------ | -------- | -------------------------------------------------------------- |
| `interface_filter` | No       | Show only memberships on this interface `{"type":"string"}`    |
| `group_filter`     | No       | Regex match on the multicast group address `{"type":"string"}` |

## list_gmp_entries

**List configured GMP receivers** · Risk: **read**

Read local multicast joins on RouterOS v7. Returns IDs for editing configured receivers. Does not report live downstream clients.

| Parameter  | Required | Definition           |
| ---------- | -------- | -------------------- |
| `disabled` | No       | `{"type":"boolean"}` |
