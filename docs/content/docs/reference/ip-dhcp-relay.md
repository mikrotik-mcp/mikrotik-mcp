---
title: "IPv4 DHCP Relay"
description: "IPv4 DHCP relay agents with Option 82 support (`/ip dhcp-relay`)."
---

## Tools

- [Add IPv4 DHCP Relay](#add_ip_dhcp_relay)
- [List IPv4 DHCP Relays](#list_ip_dhcp_relays)
- [Update IPv4 DHCP Relay](#update_ip_dhcp_relay)
- [Remove IPv4 DHCP Relay](#remove_ip_dhcp_relay)

## add_ip_dhcp_relay

**Add IPv4 DHCP Relay** · Risk: **write**

Creates an IPv4 DHCP relay agent (`/ip dhcp-relay add`) that forwards DHCP requests from a local interface to one or more upstream DHCP servers. For IPv6 use add_ipv6_dhcp_relay.

| Parameter                 | Required | Definition                                                                                                                                                                                                                 |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`               | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                       |
| `dhcp_server_vrf`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                          |
| `local_address_as_src_ip` | No       | `{"type":"boolean"}`                                                                                                                                                                                                       |
| `name`                    | No       | Relay name. Omit for an automatically assigned name. `{"type":"string","minLength":1}`                                                                                                                                     |
| `interface`               | Yes      | Interface facing DHCP clients `{"type":"string"}`                                                                                                                                                                          |
| `dhcp_server`             | Yes      | Comma-separated upstream DHCP server IPv4 addresses. Use dhcp_server_vrf for the routing table. `{"type":"string","pattern":"^[^\\p{Cc}]+$"}`                                                                              |
| `local_address`           | No       | Local source IPv4 address for relayed packets `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}` |
| `delay_threshold`         | No       | Minimum client delay before forwarding, e.g. 5s or 1m30s. Use none or zero to disable the threshold. `{"type":"string"}`                                                                                                   |
| `add_relay_info`          | No       | Insert DHCP Option 82 relay agent info `{"type":"boolean"}`                                                                                                                                                                |
| `relay_info_remote_id`    | No       | `{"type":"string"}`                                                                                                                                                                                                        |
| `disabled`                | No       | Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3). `{"type":"boolean"}`                                                                                                                  |

## list_ip_dhcp_relays

**List IPv4 DHCP Relays** · Risk: **read**

Lists IPv4 DHCP relay agents (`/ip dhcp-relay print detail`).

| Parameter          | Required | Definition          |
| ------------------ | -------- | ------------------- |
| `name_filter`      | No       | `{"type":"string"}` |
| `interface_filter` | No       | `{"type":"string"}` |

## update_ip_dhcp_relay

**Update IPv4 DHCP Relay** · Risk: **write-idempotent**

Modifies an existing IPv4 DHCP relay (`/ip dhcp-relay set`). Supports `unset`. Renaming verifies the original row ID and returns confirmation.

| Parameter                 | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dhcp_server_vrf`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `local_address_as_src_ip` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `name`                    | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`                | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                         |
| `interface`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dhcp_server`             | No       | Comma-separated upstream DHCP server IPv4 addresses. Use dhcp_server_vrf for the routing table. `{"type":"string","pattern":"^[^\\p{Cc}]+$"}`                                                                                                                |
| `local_address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `delay_threshold`         | No       | Minimum client delay before forwarding, e.g. 5s or 1m30s. Use none or zero to disable the threshold. `{"type":"string"}`                                                                                                                                     |
| `add_relay_info`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `relay_info_remote_id`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                   | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_ip_dhcp_relay

**Remove IPv4 DHCP Relay** · Risk: **destructive**

Removes an IPv4 DHCP relay agent (`/ip dhcp-relay remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
