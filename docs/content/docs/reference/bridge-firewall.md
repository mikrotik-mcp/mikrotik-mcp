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

| Parameter            | Required | Definition                                                                                                                                              |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain`              | Yes      | Bridge filter chain `{"anyOf":[{"type":"string","enum":["input","forward","output"]},{"type":"string"}]}`                                               |
| `action`             | Yes      | Action: 'accept', 'drop', 'jump', 'log', 'mark-packet', 'passthrough', 'return' `{"type":"string"}`                                                     |
| `in_bridge`          | No       | `{"type":"string"}`                                                                                                                                     |
| `out_bridge`         | No       | `{"type":"string"}`                                                                                                                                     |
| `in_interface`       | No       | `{"type":"string"}`                                                                                                                                     |
| `out_interface`      | No       | `{"type":"string"}`                                                                                                                                     |
| `in_interface_list`  | No       | `{"type":"string"}`                                                                                                                                     |
| `out_interface_list` | No       | `{"type":"string"}`                                                                                                                                     |
| `src_mac_address`    | No       | `{"type":"string"}`                                                                                                                                     |
| `dst_mac_address`    | No       | `{"type":"string"}`                                                                                                                                     |
| `mac_protocol`       | No       | e.g. 'ip', 'ipv6', 'arp', 'vlan', '802.2' `{"type":"string"}`                                                                                           |
| `ip_protocol`        | No       | `{"type":"string"}`                                                                                                                                     |
| `src_address`        | No       | `{"type":"string"}`                                                                                                                                     |
| `dst_address`        | No       | `{"type":"string"}`                                                                                                                                     |
| `src_port`           | No       | `{"type":"string"}`                                                                                                                                     |
| `dst_port`           | No       | `{"type":"string"}`                                                                                                                                     |
| `vlan_id`            | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                            |
| `packet_mark`        | No       | `{"type":"string"}`                                                                                                                                     |
| `new_packet_mark`    | No       | `{"type":"string"}`                                                                                                                                     |
| `jump_target`        | No       | `{"type":"string"}`                                                                                                                                     |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                     |
| `disabled`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                    |
| `log`                | No       | `{"default":false,"type":"boolean"}`                                                                                                                    |
| `log_prefix`         | No       | `{"type":"string"}`                                                                                                                                     |
| `preview`            | No       | Resolve place_before and show the exact command without adding a rule. On apply, save the returned stable ID for targeted removal. `{"type":"boolean"}` |
| `place_before`       | No       | Rule ID (*N) or position to insert before `{"type":"string"}`                                                                                           |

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

| Parameter            | Required | Definition                                                                                                                                                                                                                                                   |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rule_id`            | Yes      | Rule ID from list_bridge_filter_rules, e.g. '*1' `{"type":"string"}`                                                                                                                                                                                         |
| `chain`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `action`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_bridge`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_bridge`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface_list`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface_list` | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_mac_address`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_mac_address`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mac_protocol`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `ip_protocol`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_address`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_address`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_port`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_port`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `vlan_id`            | No       | IEEE 802.1Q VLAN ID (1–4094) `{"type":"integer","minimum":1,"maximum":4094}`                                                                                                                                                                                 |
| `packet_mark`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_packet_mark`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `jump_target`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log`                | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log_prefix`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `unset`              | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_bridge_filter_rule

**Remove Bridge L2 Filter Rule** · Risk: **destructive**

Deletes a bridge filter rule (`/interface bridge filter remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## create_bridge_nat_rule

**Create Bridge L2 NAT Rule** · Risk: **write**

Creates a Layer-2 bridge NAT rule (`/interface bridge nat add`) — MAC src-nat/dst-nat, ARP reply-only, redirect to bridge CPU, or mark-packet.

| Parameter                  | Required | Definition                                                                                                 |
| -------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `chain`                    | Yes      | `{"anyOf":[{"type":"string","enum":["srcnat","dstnat"]},{"type":"string"}]}`                               |
| `action`                   | Yes      | Action: 'src-nat', 'dst-nat', 'redirect', 'accept', 'drop', 'arp-reply', 'mark-packet' `{"type":"string"}` |
| `in_bridge`                | No       | `{"type":"string"}`                                                                                        |
| `out_bridge`               | No       | `{"type":"string"}`                                                                                        |
| `in_interface`             | No       | `{"type":"string"}`                                                                                        |
| `out_interface`            | No       | `{"type":"string"}`                                                                                        |
| `in_interface_list`        | No       | `{"type":"string"}`                                                                                        |
| `out_interface_list`       | No       | `{"type":"string"}`                                                                                        |
| `src_mac_address`          | No       | `{"type":"string"}`                                                                                        |
| `dst_mac_address`          | No       | `{"type":"string"}`                                                                                        |
| `mac_protocol`             | No       | `{"type":"string"}`                                                                                        |
| `to_src_mac_address`       | No       | `{"type":"string"}`                                                                                        |
| `to_dst_mac_address`       | No       | `{"type":"string"}`                                                                                        |
| `to_arp_reply_mac_address` | No       | `{"type":"string"}`                                                                                        |
| `comment`                  | No       | `{"type":"string"}`                                                                                        |
| `disabled`                 | No       | `{"default":false,"type":"boolean"}`                                                                       |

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
| `action`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_bridge`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_bridge`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface_list`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface_list`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_mac_address`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_mac_address`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mac_protocol`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `to_src_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `to_dst_mac_address`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `to_arp_reply_mac_address` | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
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

| Parameter       | Required | Definition                                               |
| --------------- | -------- | -------------------------------------------------------- |
| `bridge_filter` | No       | `{"type":"string"}`                                      |
| `group_filter`  | No       | Partial multicast group IP/MAC match `{"type":"string"}` |
