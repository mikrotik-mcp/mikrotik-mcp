---
title: "IPv6 Tunnels"
description: "GRE6, IPIPv6, EoIPv6, and 6to4 IPv6 encapsulation tunnels (`/interface gre6|ipipv6|eoipv6|6to4`)."
---

## Tools

- [Create IPv6 Tunnel Interface (GRE6 / IPIPv6 / EoIPv6 / 6to4)](#create_ipv6_tunnel)
- [List IPv6 Tunnel Interfaces](#list_ipv6_tunnels)
- [Update IPv6 Tunnel Interface](#update_ipv6_tunnel)
- [Remove IPv6 Tunnel Interface](#remove_ipv6_tunnel)

## create_ipv6_tunnel

**Create IPv6 Tunnel Interface (GRE6 / IPIPv6 / EoIPv6 / 6to4)** · Risk: **write**

Creates an IPv6 encapsulation tunnel interface: `/interface gre6 add`, `/interface ipipv6 add`, `/interface eoipv6 add`, or `/interface 6to4 add`. For IPv4 tunnels use create_gre_tunnel / create_ipip_tunnel / create_eoip_tunnel. Supply a unique mac_address to copy EoIPv6. A 6to4 copy with a specified remote_address is created disabled until its destination is verified.

| Parameter                    | Required | Definition                                                                                                                                                                                                                       |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                             |
| `type`                       | Yes      | Tunnel type: gre6, ipipv6, eoipv6, or 6to4 `{"type":"string","enum":["gre6","ipipv6","eoipv6","6to4"]}`                                                                                                                          |
| `name`                       | Yes      | Tunnel interface name, e.g. 'gre6-branch' `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                 |
| `remote_address`             | No       | Remote IPv6 (or IPv4 for 6to4) endpoint address `{"type":"string"}`                                                                                                                                                              |
| `local_address`              | No       | Local endpoint address `{"type":"string"}`                                                                                                                                                                                       |
| `arp_accept`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                             |
| `loop_protect`               | No       | `{"type":"string","enum":["default","off","on"]}`                                                                                                                                                                                |
| `loop_protect_send_interval` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                |
| `loop_protect_disable_time`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                |
| `arp`                        | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                     |
| `arp_timeout`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                |
| `mac_address`                | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                |
| `tunnel_id`                  | No       | Required for eoipv6 (0-65535) `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                   |
| `dont_fragment`              | No       | `{"type":"string","enum":["inherit","no"]}`                                                                                                                                                                                      |
| `dscp`                       | No       | 0–63 or inherit. The tool reads this back after writing. Some GRE6 versions return no DSCP value. `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^(inherit\|[0-9]\|[1-5][0-9]\|6[0-3])$"}]}` |
| `keepalive`                  | No       | `{"type":"string"}`                                                                                                                                                                                                              |
| `clamp_tcp_mss`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                             |
| `ipsec_secret`               | No       | `{"type":"string"}`                                                                                                                                                                                                              |
| `mtu`                        | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                                                                              |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                                             |

## list_ipv6_tunnels

**List IPv6 Tunnel Interfaces** · Risk: **read**

Lists IPv6 tunnel interfaces (`/interface gre6|ipipv6|eoipv6|6to4 print detail`). Pass `type` to inspect a specific protocol or omit to inspect all four.

| Parameter     | Required | Definition                                                                                                     |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `type`        | No       | Optional tunnel type; omit to list all four types `{"type":"string","enum":["gre6","ipipv6","eoipv6","6to4"]}` |
| `name_filter` | No       | `{"type":"string"}`                                                                                            |

## update_ipv6_tunnel

**Update IPv6 Tunnel Interface** · Risk: **write-idempotent**

Modifies an existing `gre6`, `ipipv6`, `eoipv6`, or `6to4` tunnel (`/interface <type> set`). Supports `unset`.

| Parameter                    | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`                       | Yes      | `{"type":"string","enum":["gre6","ipipv6","eoipv6","6to4"]}`                                                                                                                                                                                                 |
| `name`                       | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`                   | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `remote_address`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `local_address`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `arp_accept`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `loop_protect`               | No       | `{"type":"string","enum":["default","off","on"]}`                                                                                                                                                                                                            |
| `loop_protect_send_interval` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `loop_protect_disable_time`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp`                        | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                                                 |
| `arp_timeout`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `mac_address`                | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `tunnel_id`                  | No       | Required for eoipv6 (0-65535) `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                                               |
| `dont_fragment`              | No       | `{"type":"string","enum":["inherit","no"]}`                                                                                                                                                                                                                  |
| `dscp`                       | No       | 0–63 or inherit. The tool reads this back after writing. Some GRE6 versions return no DSCP value. `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^(inherit\|[0-9]\|[1-5][0-9]\|6[0-3])$"}]}`                             |
| `keepalive`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `clamp_tcp_mss`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `ipsec_secret`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mtu`                        | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_ipv6_tunnel

**Remove IPv6 Tunnel Interface** · Risk: **destructive**

Deletes a `gre6`, `ipipv6`, `eoipv6`, or `6to4` tunnel interface.

| Parameter | Required | Definition                                                   |
| --------- | -------- | ------------------------------------------------------------ |
| `type`    | Yes      | `{"type":"string","enum":["gre6","ipipv6","eoipv6","6to4"]}` |
| `name`    | Yes      | `{"type":"string"}`                                          |
