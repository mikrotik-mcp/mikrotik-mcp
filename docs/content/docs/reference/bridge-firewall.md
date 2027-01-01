---
title: "Bridge Firewall & MDB"
description: "Layer-2 bridge filter rules, bridge NAT rules, and IGMP/MLD multicast database (`/interface bridge filter|nat|mdb`)."
---

## Tools

- [Create Bridge L2 Filter Rule](#create_bridge_filter_rule)
- [List Bridge L2 Filter Rules](#list_bridge_filter_rules)
- [Update Bridge L2 Filter Rule](#update_bridge_filter_rule)
- [Remove Bridge L2 Filter Rule](#remove_bridge_filter_rule)
- [Create Bridge L2 NAT Rule](#create_bridge_nat_rule)
- [List Bridge L2 NAT Rules](#list_bridge_nat_rules)
- [Update Bridge L2 NAT Rule](#update_bridge_nat_rule)
- [Remove Bridge L2 NAT Rule](#remove_bridge_nat_rule)
- [List Bridge Multicast Database (IGMP/MLD Snooping)](#list_bridge_mdb)

## create_bridge_filter_rule

**Create Bridge L2 Filter Rule** · Risk: **write**

Creates a Layer-2 bridge firewall filter rule (`/interface bridge filter add`) — filter Ethernet frames by MAC address, MAC protocol, VLAN ID, in/out bridge or port, or IP protocol.

| Parameter             | Required | Definition                                                                                                                                                           |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain`               | Yes      | Bridge filter chain `{"anyOf":[{"type":"string","enum":["input","forward","output"]},{"type":"string"}]}`                                                            |
| `action`              | Yes      | `{"type":"string","enum":["accept","drop","jump","log","mark-packet","passthrough","return","set-priority"]}`                                                        |
| `in_bridge`           | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_bridge`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_interface`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_interface`       | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_interface_list`   | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_interface_list`  | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_bridge_list`      | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_bridge_list`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_mac_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_mac_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `mac_protocol`        | No       | For example ip, ipv6, arp, vlan or 802.2 `{"type":"string","minLength":1}`                                                                                           |
| `ip_protocol`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_address6`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_address6`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `vlan_id`             | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                                         |
| `vlan_priority`       | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^!?[0-7]$"}]}`                                                                     |
| `vlan_encap`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `packet_mark`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `new_packet_mark`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `jump_target`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `new_priority`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","const":"from-ingress"}]}`                                                                    |
| `ingress_priority`    | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`               |
| `packet_type`         | No       | `{"type":"string","pattern":"^!?(?:host\|broadcast\|multicast\|other-host)$"}`                                                                                       |
| `limit`               | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `passthrough`         | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `802_3_sap`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","minLength":1}]}`                                                                           |
| `802_3_type`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_opcode`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_hardware_type`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_packet_type`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_src_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_dst_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_src_mac_address` | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_dst_mac_address` | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_gratuitous`      | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `stp_type`            | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_flags`           | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_root_priority`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_root_address`    | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_root_cost`       | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_sender_priority` | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_sender_address`  | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_port`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_msg_age`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_max_age`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_hello_time`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_forward_delay`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `tls_host`            | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                  |
| `copy_from`           | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `log`                 | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `log_prefix`          | No       | `{"type":"string"}`                                                                                                                                                  |
| `preview`             | No       | Resolve place_before and show the exact command without adding a rule. On apply, save the returned stable ID for targeted removal. `{"type":"boolean"}`              |
| `place_before`        | No       | Rule ID (*N) or position to insert before `{"type":"string"}`                                                                                                        |

## list_bridge_filter_rules

**List Bridge L2 Filter Rules** · Risk: **read**

Lists Layer-2 bridge firewall filter rules (`/interface bridge filter print detail`). Supports `chain_filter`, `action_filter`, `comment_filter`, and `show_ids`.

| Parameter        | Required | Definition                          |
| ---------------- | -------- | ----------------------------------- |
| `chain_filter`   | No       | `{"type":"string"}`                 |
| `action_filter`  | No       | `{"type":"string"}`                 |
| `comment_filter` | No       | `{"type":"string"}`                 |
| `show_ids`       | No       | `{"default":true,"type":"boolean"}` |

## update_bridge_filter_rule

**Update Bridge L2 Filter Rule** · Risk: **write-idempotent**

Modifies an existing bridge filter rule (`/interface bridge filter set`). Supports `unset`.

| Parameter             | Required | Definition                                                                                                                                                                                                                                                   |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rule_id`             | Yes      | Rule ID from list_bridge_filter_rules, e.g. '*1' `{"type":"string"}`                                                                                                                                                                                         |
| `chain`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `action`              | No       | `{"type":"string","enum":["accept","drop","jump","log","mark-packet","passthrough","return","set-priority"]}`                                                                                                                                                |
| `in_bridge`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_interface`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_interface`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_interface_list`   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_interface_list`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_bridge_list`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge_list`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_mac_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_mac_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `mac_protocol`        | No       | For example ip, ipv6, arp, vlan or 802.2 `{"type":"string","minLength":1}`                                                                                                                                                                                   |
| `ip_protocol`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_address6`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_address6`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `vlan_id`             | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                                                                                                                                 |
| `vlan_priority`       | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^!?[0-7]$"}]}`                                                                                                                                                             |
| `vlan_encap`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `packet_mark`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_packet_mark`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `jump_target`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_priority`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","const":"from-ingress"}]}`                                                                                                                                                            |
| `ingress_priority`    | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`                                                                                                       |
| `packet_type`         | No       | `{"type":"string","pattern":"^!?(?:host\|broadcast\|multicast\|other-host)$"}`                                                                                                                                                                               |
| `limit`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `passthrough`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `802_3_sap`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","minLength":1}]}`                                                                                                                                                                   |
| `802_3_type`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_opcode`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_hardware_type`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_packet_type`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_src_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_dst_address`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_src_mac_address` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_dst_mac_address` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_gratuitous`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `stp_type`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_flags`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_root_priority`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_root_address`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_root_cost`       | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_sender_priority` | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_sender_address`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_port`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_msg_age`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_max_age`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_hello_time`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_forward_delay`   | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `tls_host`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log_prefix`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `unset`               | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_bridge_filter_rule

**Remove Bridge L2 Filter Rule** · Risk: **destructive**

Deletes a bridge filter rule (`/interface bridge filter remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## create_bridge_nat_rule

**Create Bridge L2 NAT Rule** · Risk: **write**

Creates a Layer-2 bridge NAT rule (`/interface bridge nat add`) — MAC src-nat/dst-nat, ARP reply-only, redirect to bridge CPU, or mark-packet.

| Parameter                  | Required | Definition                                                                                                                                                           |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain`                    | Yes      | `{"anyOf":[{"type":"string","enum":["srcnat","dstnat"]},{"type":"string"}]}`                                                                                         |
| `action`                   | Yes      | `{"type":"string","enum":["accept","arp-reply","drop","dst-nat","jump","log","mark-packet","passthrough","redirect","return","set-priority","src-nat"]}`             |
| `in_bridge`                | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_bridge`               | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_interface`             | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_interface`            | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_interface_list`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_interface_list`       | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `in_bridge_list`           | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `out_bridge_list`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_mac_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_mac_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `mac_protocol`             | No       | For example ip, ipv6, arp, vlan or 802.2 `{"type":"string","minLength":1}`                                                                                           |
| `ip_protocol`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_address`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_address`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_address6`             | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_address6`             | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `src_port`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `dst_port`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `vlan_id`                  | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                                         |
| `vlan_priority`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^!?[0-7]$"}]}`                                                                     |
| `vlan_encap`               | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `packet_mark`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `new_packet_mark`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `jump_target`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `new_priority`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","const":"from-ingress"}]}`                                                                    |
| `ingress_priority`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`               |
| `packet_type`              | No       | `{"type":"string","pattern":"^!?(?:host\|broadcast\|multicast\|other-host)$"}`                                                                                       |
| `limit`                    | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `passthrough`              | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `802_3_sap`                | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","minLength":1}]}`                                                                           |
| `802_3_type`               | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_opcode`               | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_hardware_type`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_packet_type`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                         |
| `arp_src_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_dst_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_src_mac_address`      | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_dst_mac_address`      | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `arp_gratuitous`           | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `stp_type`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_flags`                | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_root_priority`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_root_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_root_cost`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_sender_priority`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_sender_address`       | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `stp_port`                 | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_msg_age`              | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_max_age`              | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_hello_time`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `stp_forward_delay`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                |
| `tls_host`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `to_src_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                  |
| `to_dst_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                  |
| `to_arp_reply_mac_address` | No       | `{"type":"string"}`                                                                                                                                                  |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                  |
| `copy_from`                | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `log`                      | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `log_prefix`               | No       | `{"type":"string"}`                                                                                                                                                  |
| `preview`                  | No       | Resolve place_before and show the exact command without adding a rule. On apply, save the returned stable ID for targeted removal. `{"type":"boolean"}`              |
| `place_before`             | No       | Rule ID (*N) or position to insert before `{"type":"string"}`                                                                                                        |

## list_bridge_nat_rules

**List Bridge L2 NAT Rules** · Risk: **read**

Lists Layer-2 bridge NAT rules (`/interface bridge nat print detail`).

| Parameter        | Required | Definition                          |
| ---------------- | -------- | ----------------------------------- |
| `chain_filter`   | No       | `{"type":"string"}`                 |
| `comment_filter` | No       | `{"type":"string"}`                 |
| `show_ids`       | No       | `{"default":true,"type":"boolean"}` |

## update_bridge_nat_rule

**Update Bridge L2 NAT Rule** · Risk: **write-idempotent**

Modifies an existing bridge NAT rule (`/interface bridge nat set`). Supports `unset`.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                   |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rule_id`                  | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `chain`                    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `action`                   | No       | `{"type":"string","enum":["accept","arp-reply","drop","dst-nat","jump","log","mark-packet","passthrough","redirect","return","set-priority","src-nat"]}`                                                                                                     |
| `in_bridge`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_interface`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_interface`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_interface_list`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_interface_list`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_bridge_list`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge_list`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_mac_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_mac_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `mac_protocol`             | No       | For example ip, ipv6, arp, vlan or 802.2 `{"type":"string","minLength":1}`                                                                                                                                                                                   |
| `ip_protocol`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_address`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_address`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_address6`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_address6`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `src_port`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_port`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `vlan_id`                  | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                                                                                                                                 |
| `vlan_priority`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^!?[0-7]$"}]}`                                                                                                                                                             |
| `vlan_encap`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `packet_mark`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_packet_mark`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `jump_target`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_priority`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","const":"from-ingress"}]}`                                                                                                                                                            |
| `ingress_priority`         | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`                                                                                                       |
| `packet_type`              | No       | `{"type":"string","pattern":"^!?(?:host\|broadcast\|multicast\|other-host)$"}`                                                                                                                                                                               |
| `limit`                    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `passthrough`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `802_3_sap`                | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","minLength":1}]}`                                                                                                                                                                   |
| `802_3_type`               | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_opcode`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_hardware_type`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_packet_type`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","minLength":1}]}`                                                                                                                                                                 |
| `arp_src_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_dst_address`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_src_mac_address`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_dst_mac_address`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `arp_gratuitous`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `stp_type`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_flags`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_root_priority`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_root_address`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_root_cost`            | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_sender_priority`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_sender_address`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `stp_port`                 | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_msg_age`              | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_max_age`              | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_hello_time`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `stp_forward_delay`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":65535},{"type":"string","pattern":"^!?\\d{1,5}(?:-\\d{1,5})?$"}]}`                                                                                                                                        |
| `tls_host`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `to_src_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `to_dst_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `to_arp_reply_mac_address` | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `log`                      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log_prefix`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_bridge_nat_rule

**Remove Bridge L2 NAT Rule** · Risk: **destructive**

Deletes a bridge NAT rule (`/interface bridge nat remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## list_bridge_mdb

**List Bridge Multicast Database (IGMP/MLD Snooping)** · Risk: **read**

Lists Layer-2 multicast group memberships learned or statically configured on bridges (`/interface bridge mdb print detail`). Optional `bridge_filter` and `group_filter`.

| Parameter             | Required | Definition                                                                                                                 |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`          | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}` |
| `show_ids`            | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                          |
| `disabled_only`       | No       | `{"type":"boolean"}`                                                                                                       |
| `bridge_filter`       | No       | Exact bridge name `{"type":"string"}`                                                                                      |
| `dynamic_only`        | No       | `{"type":"boolean"}`                                                                                                       |
| `vid_filter`          | No       | Exact VLAN ID in the forwarding table `{"type":"integer","minimum":1,"maximum":4094}`                                      |
| `interface_filter`    | No       | Complete comma-separated list of configured ports in RouterOS order `{"type":"string","minLength":1}`                      |
| `on_interface_filter` | No       | Complete comma-separated list of subscribed ports in RouterOS order `{"type":"string","minLength":1}`                      |
| `group_filter`        | No       | Partial multicast group IP/MAC match `{"type":"string"}`                                                                   |
| `exact_group`         | No       | Exact multicast group IP or MAC. Omit group_filter. `{"type":"string","minLength":1}`                                      |
