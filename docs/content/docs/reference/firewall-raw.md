---
title: "Firewall — IPv4 Raw"
description: "Inspect IPv4 raw firewall rules before connection tracking (`/ip firewall raw`)."
---

## Tools

- [Create IPv4 Firewall Raw Rule](#create_raw_rule)
- [List IPv4 Firewall Raw Rules](#list_raw_rules)
- [Get IPv4 Firewall Raw Rule Details](#get_raw_rule)
- [Update IPv4 Firewall Raw Rule](#update_raw_rule)
- [Remove IPv4 Firewall Raw Rule](#remove_raw_rule)
- [Move IPv4 Firewall Raw Rule](#move_raw_rule)
- [Enable IPv4 Firewall Raw Rule](#enable_raw_rule)
- [Disable IPv4 Firewall Raw Rule](#disable_raw_rule)

## create_raw_rule

**Create IPv4 Firewall Raw Rule** · Risk: **write**

Creates an IPv4 firewall raw rule (`/ip firewall raw add`) — the pre-connection-tracking table for IPv4 traffic. Use to drop DDoS/spoofed traffic cheaply before conntrack (`action=drop`) or to exempt flows from connection tracking (`action=notrack`). For IPv6 raw rules use create_ipv6_raw_rule. Supports `place_before` with a stable `.id`.

| Parameter                   | Required | Definition                                                                                                                                                                                                                                                |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in_bridge_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `in_bridge_port_list`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `out_bridge_port`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `out_bridge_port_list`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `tos`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `tls_host`                  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `content`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `dst_limit`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `fragment`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                      |
| `hotspot`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `icmp_options`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `ingress_priority`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`                                                                                                    |
| `ipv4_options`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `nth`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `packet_mark`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `per_connection_classifier` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `priority`                  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `psd`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `random`                    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `time`                      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `ttl`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                         |
| `chain`                     | Yes      | Chain: 'prerouting', 'output', or a custom chain `{"type":"string"}`                                                                                                                                                                                      |
| `action`                    | Yes      | `{"type":"string","enum":["accept","add-dst-to-address-list","add-src-to-address-list","drop","jump","log","notrack","passthrough","return"]}`                                                                                                            |
| `src_address`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `dst_address`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `src_port`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `dst_port`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `port`                      | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `protocol`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `in_interface`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `out_interface`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `in_interface_list`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `out_interface_list`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `src_address_list`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `dst_address_list`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `src_address_type`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `dst_address_type`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `src_mac_address`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `tcp_flags`                 | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `tcp_mss`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `packet_size`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `dscp`                      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]}`                                                                                                    |
| `ipsec_policy`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `limit`                     | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `jump_target`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `address_list`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `address_list_timeout`      | No       | Whole seconds from 0 to 21474836 (35w3d13h13m56s), none-dynamic (also 0s) or none-static. `{"anyOf":[{"type":"string","description":"Use none-dynamic or a RouterOS duration in whole seconds (0..21474836)."},{"type":"string","const":"none-static"}]}` |
| `comment`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `copy_from`                 | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                      |
| `disabled`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                      |
| `log`                       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                      |
| `log_prefix`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                       |
| `preview`                   | No       | Resolve place_before and show the exact command without adding a rule. On apply, save the returned stable ID for targeted removal. `{"type":"boolean"}`                                                                                                   |
| `place_before`              | No       | Rule ID to insert this rule before, e.g. '*1' `{"type":"string"}`                                                                                                                                                                                         |

## list_raw_rules

**List IPv4 Firewall Raw Rules** · Risk: **read**

List IPv4 `/ip firewall raw` rules in evaluation order. Inspect prerouting drops or notrack rules before connection tracking and NAT. Supports optional `chain_filter`, `action_filter`, `comment_filter`, `disabled_only`, and `show_ids`. For IPv6 use list_ipv6_raw_rules. Use get_firewall_rule_counters for stable IDs and byte/packet counters.

| Parameter        | Required | Definition                                                                                                          |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `chain_filter`   | No       | Exact chain, e.g. prerouting or a custom chain `{"type":"string"}`                                                  |
| `action_filter`  | No       | Exact action, e.g. drop or notrack `{"type":"string"}`                                                              |
| `comment_filter` | No       | Partial comment match (regex/substring) `{"type":"string"}`                                                         |
| `disabled_only`  | No       | `{"default":false,"type":"boolean"}`                                                                                |
| `show_ids`       | No       | Include stable RouterOS `.id` values (`show-ids`) for update/move/place-before `{"default":false,"type":"boolean"}` |

## get_raw_rule

**Get IPv4 Firewall Raw Rule Details** · Risk: **read**

Retrieves full detail for a single IPv4 firewall raw rule (`/ip firewall raw print detail where .id=`). For IPv6 use get_ipv6_raw_rule.

| Parameter | Required | Definition                                                    |
| --------- | -------- | ------------------------------------------------------------- |
| `rule_id` | Yes      | Rule ID from list output e.g. "*1" or "0" `{"type":"string"}` |

## update_raw_rule

**Update IPv4 Firewall Raw Rule** · Risk: **write-idempotent**

Modifies an existing IPv4 firewall raw rule (`/ip firewall raw set`). Pass `unset` to clear properties. For IPv6 use update_ipv6_raw_rule.

| Parameter                   | Required | Definition                                                                                                                                                                                                                                                   |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `in_bridge_port`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `in_bridge_port_list`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge_port`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `out_bridge_port_list`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `tos`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `tls_host`                  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `content`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dst_limit`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `fragment`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `hotspot`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `icmp_options`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `ingress_priority`          | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]},{"type":"string","const":""}]}`                                                              |
| `ipv4_options`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `nth`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `packet_mark`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `per_connection_classifier` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `priority`                  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `psd`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `random`                    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `time`                      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `ttl`                       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `rule_id`                   | Yes      | Rule ID from list_raw_rules e.g. "*1" `{"type":"string"}`                                                                                                                                                                                                    |
| `unset`                     | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `chain`                     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `action`                    | No       | `{"type":"string","enum":["accept","add-dst-to-address-list","add-src-to-address-list","drop","jump","log","notrack","passthrough","return"]}`                                                                                                               |
| `src_address`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_address`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_port`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_port`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `port`                      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `protocol`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `in_interface_list`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `out_interface_list`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_address_list`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_address_list`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_address_type`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dst_address_type`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `src_mac_address`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `tcp_flags`                 | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `tcp_mss`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `packet_size`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dscp`                      | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^!?(?:0*[0-9]\|0*[1-5][0-9]\|0*6[0-3]\|0x0*[0-3]?[0-9a-fA-F])$"}]},{"type":"string","const":""}]}`                                                              |
| `ipsec_policy`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `limit`                     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `jump_target`               | No       | Target chain when action=jump `{"type":"string"}`                                                                                                                                                                                                            |
| `address_list`              | No       | Address list name for add-src-to-address-list / add-dst-to-address-list `{"type":"string"}`                                                                                                                                                                  |
| `address_list_timeout`      | No       | Whole seconds from 0 to 21474836 (35w3d13h13m56s), none-dynamic (also 0s) or none-static. `{"anyOf":[{"type":"string","description":"Use none-dynamic or a RouterOS duration in whole seconds (0..21474836)."},{"type":"string","const":"none-static"}]}`    |
| `comment`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log`                       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `log_prefix`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |

## remove_raw_rule

**Remove IPv4 Firewall Raw Rule** · Risk: **destructive**

Deletes an IPv4 firewall raw rule (`/ip firewall raw remove`). For IPv6 use remove_ipv6_raw_rule.

| Parameter | Required | Definition                                                |
| --------- | -------- | --------------------------------------------------------- |
| `rule_id` | Yes      | Rule ID from list_raw_rules e.g. "*1" `{"type":"string"}` |

## move_raw_rule

**Move IPv4 Firewall Raw Rule** · Risk: **write-idempotent**

Reorders an IPv4 firewall raw rule (`/ip firewall raw move`). Moves `rule_id` before `destination` (both resolved to stable `.id` values).

| Parameter     | Required | Definition                                                   |
| ------------- | -------- | ------------------------------------------------------------ |
| `rule_id`     | Yes      | Rule ID to move `{"type":"string"}`                          |
| `destination` | Yes      | Target rule ID to place this rule before `{"type":"string"}` |

## enable_raw_rule

**Enable IPv4 Firewall Raw Rule** · Risk: **write-idempotent**

Enables a disabled IPv4 firewall raw rule (`/ip firewall raw set ... disabled=no`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## disable_raw_rule

**Disable IPv4 Firewall Raw Rule** · Risk: **write-idempotent**

Disables an IPv4 firewall raw rule (`/ip firewall raw set ... disabled=yes`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |
