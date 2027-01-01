---
title: "VRRP (High Availability)"
description: "Virtual Router Redundancy Protocol active/standby failover (`/interface vrrp`)."
---

## Tools

- [Create VRRP Interface](#create_vrrp_interface)
- [List VRRP Interfaces](#list_vrrp_interfaces)
- [Update VRRP Interface](#update_vrrp_interface)
- [Remove VRRP Interface](#remove_vrrp_interface)

## create_vrrp_interface

**Create VRRP Interface** · Risk: **write**

Creates a Virtual Router Redundancy Protocol interface (`/interface vrrp add`) for active/standby gateway high availability between MikroTik routers. Assign a matching `vrid` (1-255) on both routers and higher `priority` on the primary.

| Parameter                  | Required | Definition                                                                                                                                                                                |
| -------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                      |
| `arp`                      | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                              |
| `arp_timeout`              | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                     |
| `v3_checksum_as_v2`        | No       | IPv4 VRRPv3 checksum compatibility. `{"type":"boolean"}`                                                                                                                                  |
| `remote_address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`              |
| `connection_tracking_mode` | No       | `{"type":"string","enum":["passive-active","active-active"]}`                                                                                                                             |
| `connection_tracking_port` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                          |
| `name`                     | Yes      | VRRP interface name, e.g. 'vrrp-lan' `{"type":"string","pattern":"^\\S+$"}`                                                                                                               |
| `interface`                | Yes      | Exact parent interface name or stable ID `{"type":"string"}`                                                                                                                              |
| `vrid`                     | No       | Use 1..255 for VRRP. RouterOS also stores reserved ID 0. `{"type":"integer","minimum":0,"maximum":255}`                                                                                   |
| `priority`                 | No       | Higher priority wins. Use 1..254, or 255 on a confirmed RouterOS 6 device. `{"type":"integer","minimum":1,"maximum":255}`                                                                 |
| `interval`                 | No       | Advertisement interval in 10ms increments, 10ms to 40.96s for VRRPv3 or 255s for VRRPv2. Values below 1s can cause unintended failover. `{"type":"string","minLength":1,"maxLength":128}` |
| `preemption_mode`          | No       | Allow higher-priority router to preempt master `{"type":"boolean"}`                                                                                                                       |
| `version`                  | No       | VRRP protocol version: '2' or '3' `{"type":"string","enum":["2","3"]}`                                                                                                                    |
| `v3_protocol`              | No       | Address family for VRRP v3: 'ipv4' or 'ipv6' `{"type":"string","enum":["ipv4","ipv6"]}`                                                                                                   |
| `authentication`           | No       | `{"type":"string","enum":["none","simple","ah"]}`                                                                                                                                         |
| `password`                 | No       | VRRP authentication password, at most 16 bytes. `{"type":"string","maxLength":16}`                                                                                                        |
| `sync_connection_tracking` | No       | Sync firewall conntrack state between VRRP peers (RouterOS v7) `{"type":"boolean"}`                                                                                                       |
| `group_master`             | No       | Deprecated alias of group_authority. Supply only one. `{"type":"string"}`                                                                                                                 |
| `group_authority`          | No       | Exact VRRP name or ID, self to lead the group, or none to leave it. `{"type":"string"}`                                                                                                   |
| `on_master`                | No       | Script to run when transitioning to master `{"type":"string"}`                                                                                                                            |
| `on_backup`                | No       | Script to run when transitioning to backup `{"type":"string"}`                                                                                                                            |
| `on_fail`                  | No       | Script to run on VRRP failure `{"type":"string"}`                                                                                                                                         |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                       |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                                      |

## list_vrrp_interfaces

**List VRRP Interfaces** · Risk: **read**

Lists configured VRRP HA interfaces (`/interface vrrp print detail`) with master/backup flags, VRID, priority, and parent interface.

| Parameter          | Required | Definition                                                   |
| ------------------ | -------- | ------------------------------------------------------------ |
| `name_filter`      | No       | Partial name match `{"type":"string"}`                       |
| `interface_filter` | No       | Exact parent interface name or stable ID `{"type":"string"}` |

## update_vrrp_interface

**Update VRRP Interface** · Risk: **write-idempotent**

Updates an existing VRRP interface (`/interface vrrp set [find name=...]`) — priority, preemption, scripts, conntrack sync, or disabled state. Supports `unset`. Use an empty string to clear an event script. Script updates verify the selected ID without returning script text.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                   |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arp`                      | No       | `{"type":"string","enum":["disabled","enabled","local-proxy-arp","proxy-arp","reply-only"]}`                                                                                                                                                                 |
| `arp_timeout`              | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                        |
| `v3_checksum_as_v2`        | No       | IPv4 VRRPv3 checksum compatibility. `{"type":"boolean"}`                                                                                                                                                                                                     |
| `remote_address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `connection_tracking_mode` | No       | `{"type":"string","enum":["passive-active","active-active"]}`                                                                                                                                                                                                |
| `connection_tracking_port` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                             |
| `name`                     | Yes      | Current VRRP interface name `{"type":"string"}`                                                                                                                                                                                                              |
| `new_name`                 | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `interface`                | No       | Exact replacement parent interface name or stable ID `{"type":"string"}`                                                                                                                                                                                     |
| `vrid`                     | No       | Use 1..255 for VRRP. RouterOS also stores reserved ID 0. `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                      |
| `priority`                 | No       | Higher priority wins. Use 1..254, or 255 on a confirmed RouterOS 6 device. `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                    |
| `interval`                 | No       | Advertisement interval in 10ms increments, 10ms to 40.96s for VRRPv3 or 255s for VRRPv2. Values below 1s can cause unintended failover. `{"type":"string","minLength":1,"maxLength":128}`                                                                    |
| `preemption_mode`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `version`                  | No       | `{"type":"string","enum":["2","3"]}`                                                                                                                                                                                                                         |
| `v3_protocol`              | No       | `{"type":"string","enum":["ipv4","ipv6"]}`                                                                                                                                                                                                                   |
| `authentication`           | No       | `{"type":"string","enum":["none","simple","ah"]}`                                                                                                                                                                                                            |
| `password`                 | No       | VRRP authentication password, at most 16 bytes. `{"type":"string","maxLength":16}`                                                                                                                                                                           |
| `sync_connection_tracking` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `group_master`             | No       | Deprecated alias of group_authority. Supply only one. `{"type":"string"}`                                                                                                                                                                                    |
| `group_authority`          | No       | Exact VRRP name or ID, self to lead the group, or none to leave it. `{"type":"string"}`                                                                                                                                                                      |
| `on_master`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `on_backup`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `on_fail`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_vrrp_interface

**Remove VRRP Interface** · Risk: **destructive**

Permanently deletes a VRRP interface (`/interface vrrp remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
