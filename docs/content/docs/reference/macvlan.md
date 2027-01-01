---
title: "MACVLAN & Detect Internet"
description: "Virtual MACVLAN interfaces and automatic WAN/LAN internet detection (`/interface macvlan`, `/interface detect-internet`)."
---

## Tools

- [Create MACVLAN Interface](#create_macvlan_interface)
- [List MACVLAN Interfaces](#list_macvlan_interfaces)
- [Update MACVLAN Interface](#update_macvlan_interface)
- [Remove MACVLAN Interface](#remove_macvlan_interface)
- [Get Detect-Internet Settings & State](#get_detect_internet)
- [Update Detect-Internet Settings](#update_detect_internet)

## create_macvlan_interface

**Create MACVLAN Interface** · Risk: **write**

Creates a virtual MACVLAN interface (`/interface macvlan add`) on RouterOS v7 — gives a parent Ethernet/bridge interface an additional independent MAC address (useful for multi-WAN DHCP clients on a single physical port or container isolation).

| Parameter                    | Required | Definition                                                                                                                                                           |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `arp_accept`                 | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `loop_protect`               | No       | `{"type":"string","enum":["default","off","on"]}`                                                                                                                    |
| `arp_timeout`                | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                |
| `loop_protect_disable_time`  | No       | Whole seconds from 0 to 4294967295. Zero keeps the interface disabled indefinitely after a loop. `{"type":"string"}`                                                 |
| `loop_protect_send_interval` | No       | Use 5s or a RouterOS duration in whole seconds (1..4294967295). `{"type":"string"}`                                                                                  |
| `arp`                        | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                         |
| `name`                       | Yes      | MACVLAN interface name, e.g. 'macvlan1' `{"type":"string","pattern":"^\\S+$"}`                                                                                       |
| `interface`                  | Yes      | Parent physical or bridge interface `{"type":"string"}`                                                                                                              |
| `mode`                       | No       | New interfaces use private for isolation. RouterOS defaults to bridge. Copies inherit the source mode. `{"type":"string","enum":["bridge","private"]}`               |
| `mac_address`                | No       | Explicit MAC address (auto-generated if omitted) `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$"}`                                              |
| `mtu`                        | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                    |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_macvlan_interfaces

**List MACVLAN Interfaces** · Risk: **read**

Lists MACVLAN interfaces (`/interface macvlan print detail`).

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |

## update_macvlan_interface

**Update MACVLAN Interface** · Risk: **write-idempotent**

Updates a MACVLAN interface (`/interface macvlan set [find name=...]`). Supports `unset`.

| Parameter                    | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arp_accept`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `loop_protect`               | No       | `{"type":"string","enum":["default","off","on"]}`                                                                                                                                                                                                            |
| `arp_timeout`                | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                        |
| `loop_protect_disable_time`  | No       | Whole seconds from 0 to 4294967295. Zero keeps the interface disabled indefinitely after a loop. `{"type":"string"}`                                                                                                                                         |
| `loop_protect_send_interval` | No       | Use 5s or a RouterOS duration in whole seconds (1..4294967295). `{"type":"string"}`                                                                                                                                                                          |
| `arp`                        | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                                                 |
| `name`                       | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`                   | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `interface`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mode`                       | No       | `{"type":"string","enum":["bridge","private"]}`                                                                                                                                                                                                              |
| `mac_address`                | No       | `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$"}`                                                                                                                                                                                       |
| `mtu`                        | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_macvlan_interface

**Remove MACVLAN Interface** · Risk: **destructive**

Deletes a MACVLAN interface (`/interface macvlan remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## get_detect_internet

**Get Detect-Internet Settings & State** · Risk: **read**

Reads `/interface detect-internet print` configuration (detect/lan/wan/internet interface lists) and live per-interface state (`/interface detect-internet state print`).

No tool-specific parameters.

## update_detect_internet

**Update Detect-Internet Settings** · Risk: **write-idempotent**

Configures `/interface detect-internet set` — set `detect_interface_list`, `lan_interface_list`, `wan_interface_list`, or `internet_interface_list` by full name or ID (none disables). request_interval sets the cloud check interval.

| Parameter                 | Required | Definition                                                                   |
| ------------------------- | -------- | ---------------------------------------------------------------------------- |
| `request_interval`        | No       | Use 60..86400 whole seconds in RouterOS duration syntax. `{"type":"string"}` |
| `detect_interface_list`   | No       | Interface list to probe, or 'none' `{"type":"string","minLength":1}`         |
| `lan_interface_list`      | No       | `{"type":"string","minLength":1}`                                            |
| `wan_interface_list`      | No       | `{"type":"string","minLength":1}`                                            |
| `internet_interface_list` | No       | `{"type":"string","minLength":1}`                                            |
