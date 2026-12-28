---
title: "IP VRF"
description: "Virtual Routing and Forwarding instances (`/ip vrf`)."
---

## Tools

- [Create IP VRF](#create_ip_vrf)
- [List IP VRFs](#list_ip_vrfs)
- [Update IP VRF](#update_ip_vrf)
- [Remove IP VRF](#remove_ip_vrf)

## create_ip_vrf

**Create IP VRF** · Risk: **write**

Creates a Virtual Routing and Forwarding instance (`/ip vrf add`) to isolate interfaces into an independent routing table on RouterOS v7.

| Parameter      | Required | Definition                                                                                                                                                           |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`    | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `place_before` | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                       |
| `name`         | Yes      | VRF name (also becomes the routing-table name) `{"type":"string"}`                                                                                                   |
| `interfaces`   | Yes      | Comma-separated interfaces assigned to this VRF, e.g. 'ether2,vlan10' `{"type":"string"}`                                                                            |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_ip_vrfs

**List IP VRFs** · Risk: **read**

Lists configured IP VRF instances (`/ip vrf print detail`).

| Parameter     | Required | Definition                                 |
| ------------- | -------- | ------------------------------------------ |
| `name_filter` | No       | Partial VRF name match `{"type":"string"}` |

## update_ip_vrf

**Update IP VRF** · Risk: **write-idempotent**

Updates an existing IP VRF (`/ip vrf set [find name=...]`). Supports `unset`.

| Parameter    | Required | Definition                                                                                                                                                                                                                                                   |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`       | Yes      | Current VRF name `{"type":"string"}`                                                                                                                                                                                                                         |
| `new_name`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `interfaces` | No       | Updated comma-separated interface list `{"type":"string"}`                                                                                                                                                                                                   |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_ip_vrf

**Remove IP VRF** · Risk: **destructive**

Permanently removes an IP VRF (`/ip vrf remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
