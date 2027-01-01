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
| `arp`                  | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                 |
| `lacp_user_key`        | No       | `{"type":"integer","minimum":0,"maximum":1023}`                                                                                                                                              |
| `esi`                  | No       | Ten-byte EVPN Ethernet segment identifier for 802.3ad `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$"}`                                                                 |
| `lacp_strict`          | No       | Count only collecting and distributing slaves towards min-links `{"type":"boolean"}`                                                                                                         |
| `arp_timeout`          | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                        |
| `lacp_system_priority` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                             |
| `min_links`            | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                        |
| `mlag_id`              | No       | 0..1023 on RouterOS 7.26, 0..4294967295 on 7.25.3. Zero clears the ID. `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                 |
| `mtu`                  | No       | `{"type":"integer","minimum":68,"maximum":65536}`                                                                                                                                            |
| `arp_ip_targets`       | No       | Up to 16 comma-separated IPv4 addresses. Empty text clears targets when ARP monitoring is off. `{"type":"string"}`                                                                           |
| `mii_interval`         | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                            |
| `arp_interval`         | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                            |
| `up_delay`             | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                            |
| `down_delay`           | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                            |
| `lacp_mode`            | No       | `{"type":"string","enum":["passive","active"]}`                                                                                                                                              |
| `lacp_system_id`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                            |
| `forced_mac_address`   | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                            |
| `name`                 | Yes      | Bonding interface name, e.g. 'bond-uplink' `{"type":"string","pattern":"^\\S+$"}`                                                                                                            |
| `slaves`               | Yes      | Comma-separated exact member names or IDs, e.g. 'sfp1,sfp2' `{"type":"string"}`                                                                                                              |
| `mode`                 | No       | Defaults to 802.3ad for new bonds. Copies inherit the source mode. `{"type":"string","enum":["802.3ad","active-backup","balance-alb","balance-rr","balance-tlb","balance-xor","broadcast"]}` |
| `transmit_hash_policy` | No       | Transmit hash policy for 802.3ad / balance-xor `{"type":"string","enum":["layer-2","layer-2-and-3","layer-3-and-4","encap-2-and-3","encap-3-and-4"]}`                                        |
| `lacp_rate`            | No       | LACPDU rate for 802.3ad `{"type":"string","enum":["1sec","30secs"]}`                                                                                                                         |
| `link_monitoring`      | No       | Link monitoring method: mii, arp, none `{"type":"string","enum":["mii","arp","none"]}`                                                                                                       |
| `primary`              | No       | Exact preferred member name or ID, or none to clear it `{"type":"string"}`                                                                                                                   |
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

Reads live bonding link status (`/interface bonding monitor ... once`) — active/inactive slaves, LACP state, and partner info. Read once by default, or supply duration for up to 5s of text samples. Use proplist to select columns and as_value for one JSON object.

| Parameter               | Required | Definition                                                                                                                                                                                                                           |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Single snapshot by default. For repeated sampling omit once or use false and supply duration. `{"type":"boolean"}`                                                                                                                   |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `proplist`              | No       | Distinct public columns from describe_routeros_fields. Use operation=monitor-traffic for traffic rates or monitor for status. `{"minItems":1,"maxItems":66,"type":"array","items":{"type":"string","pattern":"^[a-z0-9.-]{1,64}$"}}` |
| `as_value`              | No       | Return one JSON snapshot even with duration. Multiple interfaces return an array. Omit for a text sample series. Native units can differ across versions. `{"type":"boolean"}`                                                       |
| `name`                  | Yes      | Bonding interface name `{"type":"string"}`                                                                                                                                                                                           |

## update_bonding_interface

**Update Bonding Interface** · Risk: **write-idempotent**

Resolves the current name to one bond ID, applies `/interface bonding set` and verifies the requested values. Use primary=none to clear the preferred member.

| Parameter              | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arp`                  | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                                                 |
| `lacp_user_key`        | No       | `{"type":"integer","minimum":0,"maximum":1023}`                                                                                                                                                                                                              |
| `esi`                  | No       | Ten-byte EVPN Ethernet segment identifier for 802.3ad `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$"}`                                                                                                                                 |
| `lacp_strict`          | No       | Count only collecting and distributing slaves towards min-links `{"type":"boolean"}`                                                                                                                                                                         |
| `arp_timeout`          | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                        |
| `lacp_system_priority` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                             |
| `min_links`            | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                        |
| `mlag_id`              | No       | 0..1023 on RouterOS 7.26, 0..4294967295 on 7.25.3. Zero clears the ID. `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                 |
| `mtu`                  | No       | `{"type":"integer","minimum":68,"maximum":65536}`                                                                                                                                                                                                            |
| `arp_ip_targets`       | No       | Up to 16 comma-separated IPv4 addresses. Empty text clears targets when ARP monitoring is off. `{"type":"string"}`                                                                                                                                           |
| `mii_interval`         | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                                                                                            |
| `arp_interval`         | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                                                                                            |
| `up_delay`             | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                                                                                            |
| `down_delay`           | No       | Use a duration in whole milliseconds from 0 to 4294967295 ms. `{"type":"string"}`                                                                                                                                                                            |
| `lacp_mode`            | No       | `{"type":"string","enum":["passive","active"]}`                                                                                                                                                                                                              |
| `lacp_system_id`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `forced_mac_address`   | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `name`                 | Yes      | Current bonding interface name `{"type":"string"}`                                                                                                                                                                                                           |
| `new_name`             | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `slaves`               | No       | Comma-separated exact member names or IDs, e.g. 'sfp1,sfp2' `{"type":"string"}`                                                                                                                                                                              |
| `mode`                 | No       | `{"type":"string","enum":["802.3ad","active-backup","balance-alb","balance-rr","balance-tlb","balance-xor","broadcast"]}`                                                                                                                                    |
| `transmit_hash_policy` | No       | `{"type":"string","enum":["layer-2","layer-2-and-3","layer-3-and-4","encap-2-and-3","encap-3-and-4"]}`                                                                                                                                                       |
| `lacp_rate`            | No       | `{"type":"string","enum":["1sec","30secs"]}`                                                                                                                                                                                                                 |
| `link_monitoring`      | No       | `{"type":"string","enum":["mii","arp","none"]}`                                                                                                                                                                                                              |
| `primary`              | No       | Exact preferred member name or ID, or none to clear it `{"type":"string"}`                                                                                                                                                                                   |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_bonding_interface

**Remove Bonding Interface** · Risk: **destructive**

Permanently deletes a bonding interface (`/interface bonding remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
