---
title: "Bonding (LAG / LACP)"
description: "Link aggregation and 802.3ad LACP bonding interfaces (`/interface bonding`)."
---

## Tools

- [Create Bonding (LAG / LACP) Interface](#create_bonding_interface)
- [List Bonding Interfaces](#list_bonding_interfaces)
- [Monitor Bonding Interface Status](#monitor_bonding_interface)
- [Update Bonding Interface](#update_bonding_interface)
- [Remove Bonding Interface](#remove_bonding_interface)

## create_bonding_interface

**Create Bonding (LAG / LACP) Interface** · Risk: **write**

Creates an Ethernet link-aggregation / bonding interface (`/interface bonding add`) — supports 802.3ad (LACP), active-backup, balance-rr, balance-xor, broadcast, balance-tlb, and balance-alb.

| Parameter              | Required | Definition                                                                                                                                                                                   |
| ---------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`            | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                         |
| `arp_timeout`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `arp`                  | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                 |
| `lacp_user_key`        | No       | `{"type":"integer","minimum":0,"maximum":1023}`                                                                                                                                              |
| `esi`                  | No       | Ten-byte EVPN Ethernet segment identifier for 802.3ad `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$"}`                                                                 |
| `lacp_strict`          | No       | Count only collecting and distributing slaves towards min-links `{"type":"boolean"}`                                                                                                         |
| `lacp_mode`            | No       | `{"type":"string","enum":["passive","active"]}`                                                                                                                                              |
| `lacp_system_id`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                            |
| `lacp_system_priority` | No       | `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                             |
| `min_links`            | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                               |
| `mlag_id`              | No       | `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                             |
| `up_delay`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `down_delay`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `arp_interval`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `forced_mac_address`   | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                            |
| `name`                 | Yes      | Bonding interface name, e.g. 'bond-uplink' `{"type":"string","pattern":"^\\S+$"}`                                                                                                            |
| `slaves`               | Yes      | Comma-separated member interfaces, e.g. 'sfp1,sfp2' `{"type":"string"}`                                                                                                                      |
| `mode`                 | No       | Defaults to 802.3ad for new bonds. Copies inherit the source mode. `{"type":"string","enum":["802.3ad","active-backup","balance-alb","balance-rr","balance-tlb","balance-xor","broadcast"]}` |
| `transmit_hash_policy` | No       | Transmit hash policy for 802.3ad / balance-xor `{"type":"string","enum":["layer-2","layer-2-and-3","layer-3-and-4","encap-2-and-3","encap-3-and-4"]}`                                        |
| `lacp_rate`            | No       | LACPDU rate for 802.3ad `{"type":"string","enum":["1sec","30secs"]}`                                                                                                                         |
| `link_monitoring`      | No       | Link monitoring method: mii, arp, none `{"type":"string","enum":["mii","arp","none"]}`                                                                                                       |
| `mii_interval`         | No       | MII polling interval, e.g. '100ms' `{"type":"string"}`                                                                                                                                       |
| `arp_ip_targets`       | No       | Comma-separated ARP monitor target IPs `{"type":"string"}`                                                                                                                                   |
| `primary`              | No       | Primary slave interface for active-backup mode `{"type":"string"}`                                                                                                                           |
| `mtu`                  | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                            |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                          |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                                         |

## list_bonding_interfaces

**List Bonding Interfaces** · Risk: **read**

Lists all bonding / LAG interfaces (`/interface bonding print detail`). Optional `name_filter`.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## monitor_bonding_interface

**Monitor Bonding Interface Status** · Risk: **read**

Reads live bonding link status (`/interface bonding monitor ... once`) — active/inactive slaves, LACP state, and partner info.

| Parameter | Required | Definition                                 |
| --------- | -------- | ------------------------------------------ |
| `name`    | Yes      | Bonding interface name `{"type":"string"}` |

## update_bonding_interface

**Update Bonding Interface** · Risk: **write-idempotent**

Modifies an existing bonding interface (`/interface bonding set [find name=...]`). Supports `unset`.

| Parameter              | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arp_timeout`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp`                  | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                                                 |
| `lacp_user_key`        | No       | `{"type":"integer","minimum":0,"maximum":1023}`                                                                                                                                                                                                              |
| `esi`                  | No       | Ten-byte EVPN Ethernet segment identifier for 802.3ad `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$"}`                                                                                                                                 |
| `lacp_strict`          | No       | Count only collecting and distributing slaves towards min-links `{"type":"boolean"}`                                                                                                                                                                         |
| `lacp_mode`            | No       | `{"type":"string","enum":["passive","active"]}`                                                                                                                                                                                                              |
| `lacp_system_id`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `lacp_system_priority` | No       | `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                                                                             |
| `min_links`            | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                               |
| `mlag_id`              | No       | `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                                                                             |
| `up_delay`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `down_delay`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_interval`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `forced_mac_address`   | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `name`                 | Yes      | Current bonding interface name `{"type":"string"}`                                                                                                                                                                                                           |
| `new_name`             | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `slaves`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mode`                 | No       | `{"type":"string","enum":["802.3ad","active-backup","balance-alb","balance-rr","balance-tlb","balance-xor","broadcast"]}`                                                                                                                                    |
| `transmit_hash_policy` | No       | `{"type":"string","enum":["layer-2","layer-2-and-3","layer-3-and-4","encap-2-and-3","encap-3-and-4"]}`                                                                                                                                                       |
| `lacp_rate`            | No       | `{"type":"string","enum":["1sec","30secs"]}`                                                                                                                                                                                                                 |
| `link_monitoring`      | No       | `{"type":"string","enum":["mii","arp","none"]}`                                                                                                                                                                                                              |
| `mii_interval`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `arp_ip_targets`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `primary`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mtu`                  | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_bonding_interface

**Remove Bonding Interface** · Risk: **destructive**

Permanently deletes a bonding interface (`/interface bonding remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
