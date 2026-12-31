---
title: "Switch — Rules"
description: "Hardware switch ACL/redirect rules (`/interface ethernet switch rule`)."
---

## Tools

- [Add Switch Chip ACL Rule](#add_switch_rule)
- [List Switch Chip ACL Rules](#list_switch_rules)
- [Get Switch Chip ACL Rule Detail](#get_switch_rule)
- [Update Switch Chip ACL Rule](#update_switch_rule)
- [Remove Switch Chip ACL Rule](#remove_switch_rule)
- [Enable Switch Chip ACL Rule](#enable_switch_rule)
- [Disable Switch Chip ACL Rule](#disable_switch_rule)
- [Manage switch vlan](#manage_switch_vlan)
- [Manage switch host](#manage_switch_host)
- [Move a switch rule](#move_switch_rule)

## add_switch_rule

**Add Switch Chip ACL Rule** · Risk: **write**

Creates a hardware switch ACL/redirect rule (`/interface ethernet switch rule add`) on the built-in switch chip. Use this to match traffic in hardware at Layer 2/3 on specified source ports and redirect, rate-limit, mirror, or drop it without CPU involvement. This is NOT a software firewall rule — for software packet filtering use create_filter_rule, for address translation use create_nat_rule. Returns the created rule's detail including its `.id`.

Arguments:
switch: the switch chip the rule belongs to, e.g. 'switch1'.
ports: comma-separated source switch ports the rule matches on, e.g. 'ether1,ether2'.
new_dst_ports: redirect matched traffic to these ports (omit to leave unset, empty with confirm_drop=true drops packets).
redirect_to_cpu / copy_to_cpu / mirror: divert exclusively, duplicate, or span
matched traffic to CPU.
rate: rate limit in bits/second.
mac_protocol: e.g. 'ip', 'arp', 'vlan', or an EtherType number.

| Parameter            | Required | Definition                                                                                                                                                                                                                                            |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`          | No       | Copy a static rule from the same switch. Set disabled=true and review inherited actions before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                            |
| `place_before`       | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                        |
| `switch`             | Yes      | Owning switch chip, e.g. 'switch1' `{"type":"string","minLength":1}`                                                                                                                                                                                  |
| `ports`              | Yes      | Comma-separated source ports the rule matches `{"type":"string","minLength":1}`                                                                                                                                                                       |
| `src_address`        | No       | Source IP/mask `{"type":"string"}`                                                                                                                                                                                                                    |
| `dst_address`        | No       | Destination IP/mask `{"type":"string"}`                                                                                                                                                                                                               |
| `src_address6`       | No       | Source IPv6 address/mask `{"type":"string"}`                                                                                                                                                                                                          |
| `dst_address6`       | No       | Destination IPv6 address/mask `{"type":"string"}`                                                                                                                                                                                                     |
| `src_mac_address`    | No       | Source MAC/mask `{"type":"string"}`                                                                                                                                                                                                                   |
| `dst_mac_address`    | No       | Destination MAC/mask `{"type":"string"}`                                                                                                                                                                                                              |
| `src_port`           | No       | Layer-4 source port(s) `{"type":"string"}`                                                                                                                                                                                                            |
| `dst_port`           | No       | Layer-4 destination port(s) `{"type":"string"}`                                                                                                                                                                                                       |
| `protocol`           | No       | IP protocol, e.g. 'tcp' `{"type":"string"}`                                                                                                                                                                                                           |
| `mac_protocol`       | No       | MAC protocol, e.g. 'ip', 'arp', 'vlan' or a number `{"type":"string"}`                                                                                                                                                                                |
| `vlan_header`        | No       | Match on VLAN tag presence `{"type":"string","enum":["not-present","present"]}`                                                                                                                                                                       |
| `vlan_id`            | No       | Integer from 0 to 4095. `{"anyOf":[{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                             |
| `vlan_priority`      | No       | Integer from 0 to 7. `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                                   |
| `dscp`               | No       | Integer from 0 to 63. `{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                                 |
| `traffic_class`      | No       | Integer from 0 to 255. `{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                               |
| `flow_label`         | No       | IPv6 flow label `{"anyOf":[{"type":"integer","minimum":0,"maximum":1048575},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                                  |
| `new_dst_ports`      | No       | Redirect target ports. Empty with confirm_drop=true drops traffic. `{"type":"string"}`                                                                                                                                                                |
| `new_vlan_id`        | No       | Integer from 0 to 4095. `{"anyOf":[{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                             |
| `new_qos_profile`    | No       | Prestera QoS profile assigned to matching traffic. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                        |
| `keep_qos_fields`    | No       | Retain original PCP and DSCP. Supply new_qos_profile in the same request. `{"type":"boolean"}`                                                                                                                                                        |
| `cpu_high_priority`  | No       | Use CPU queue 1. Enabling requires redirect_to_cpu or copy_to_cpu in the same request. `{"type":"boolean"}`                                                                                                                                           |
| `new_vrf`            | No       | Ingress VRF. On 98DX2xxx and 98DX3xxx, a non-main VRF redirects traffic to the CPU. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                                       |
| `confirm_vrf_change` | No       | Acknowledge hardware VRF support, the routing policy and possible CPU redirection. `{"type":"boolean"}`                                                                                                                                               |
| `confirm_drop`       | No       | Set true with an empty new_dst_ports to drop matched traffic. `{"type":"boolean"}`                                                                                                                                                                    |
| `new_vlan_priority`  | No       | Integer from 0 to 7. `{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}]}`                                                                                                                   |
| `redirect_to_cpu`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                  |
| `copy_to_cpu`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                  |
| `mirror`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                  |
| `rate`               | No       | Rate limit in bits/second `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 4294967295."},{"type":"string","pattern":"^\\d+[kMG]$"}]}` |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                   |
| `disabled`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                  |

## list_switch_rules

**List Switch Chip ACL Rules** · Risk: **read**

Lists all hardware switch ACL/redirect rules (`/interface ethernet switch rule print`) on the switch chip. Use this to audit or discover existing rules before adding or updating. Optional filters narrow by switch chip name, port name substring, or disabled-only status. For software firewall rules use list_filter_rules; for NAT rules use list_nat_rules. Returns a formatted table of all matching rules including their `.id` values needed by get_switch_rule, update_switch_rule, remove_switch_rule, enable_switch_rule, and disable_switch_rule.

| Parameter       | Required | Definition                           |
| --------------- | -------- | ------------------------------------ |
| `switch_filter` | No       | `{"type":"string"}`                  |
| `ports_filter`  | No       | `{"type":"string"}`                  |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}` |

## get_switch_rule

**Get Switch Chip ACL Rule Detail** · Risk: **read**

Fetches full detail of a single hardware switch ACL/redirect rule (`/interface ethernet switch rule print detail where .id=…`). Use this to inspect all match criteria and action fields of one rule. `rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). For a tabular overview of all rules use list_switch_rules; for software firewall rule detail use get_filter_rule.

| Parameter | Required | Definition                                           |
| --------- | -------- | ---------------------------------------------------- |
| `rule_id` | Yes      | RouterOS '.id', e.g. '*1' or '0' `{"type":"string"}` |

## update_switch_rule

**Update Switch Chip ACL Rule** · Risk: **write-idempotent**

Modifies an existing hardware switch ACL/redirect rule (`/interface ethernet switch rule set`) by `.id`. Use this to change match criteria (ports, addresses, VLAN, protocol) or actions (redirect target ports, mirror, rate limit, disabled state). An empty new_dst_ports clears redirection unless confirm_drop=true. Use unset to clear optional matches. `rule_id` takes the `.id` from list_switch_rules. Returns the updated rule's full detail. For software firewall rule edits use update_filter_rule; to only toggle the enabled state use enable_switch_rule or disable_switch_rule.

| Parameter            | Required | Definition                                                                                                                                                                                                                                                                                                                         |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unset`              | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}`                                                                       |
| `rule_id`            | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `switch`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `ports`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `src_address`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `dst_address`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `src_address6`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `dst_address6`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `src_mac_address`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `dst_mac_address`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `src_port`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `dst_port`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `protocol`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `mac_protocol`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `vlan_header`        | No       | `{"type":"string","enum":["not-present","present"]}`                                                                                                                                                                                                                                                                               |
| `vlan_id`            | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 4095."},{"type":"string","const":""}]}`                                                                                                                                 |
| `vlan_priority`      | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 7."},{"type":"string","const":""}]}`                                                                                                                                       |
| `dscp`               | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":63},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 63."},{"type":"string","const":""}]}`                                                                                                                                     |
| `traffic_class`      | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":255},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 255."},{"type":"string","const":""}]}`                                                                                                                                   |
| `flow_label`         | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":1048575},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 1048575."},{"type":"string","const":""}]}`                                                                                                                           |
| `new_dst_ports`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `new_vlan_id`        | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 4095."},{"type":"string","const":""}]}`                                                                                                                                 |
| `new_qos_profile`    | No       | Prestera QoS profile assigned to matching traffic. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                                                                                                     |
| `keep_qos_fields`    | No       | Retain original PCP and DSCP. Supply new_qos_profile in the same request. `{"type":"boolean"}`                                                                                                                                                                                                                                     |
| `cpu_high_priority`  | No       | Use CPU queue 1. Enabling requires redirect_to_cpu or copy_to_cpu in the same request. `{"type":"boolean"}`                                                                                                                                                                                                                        |
| `new_vrf`            | No       | Ingress VRF. On 98DX2xxx and 98DX3xxx, a non-main VRF redirects traffic to the CPU. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                                                                    |
| `confirm_vrf_change` | No       | Acknowledge hardware VRF support, the routing policy and possible CPU redirection. `{"type":"boolean"}`                                                                                                                                                                                                                            |
| `confirm_drop`       | No       | Set true with an empty new_dst_ports to drop matched traffic. `{"type":"boolean"}`                                                                                                                                                                                                                                                 |
| `new_vlan_priority`  | No       | `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":7},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 7."},{"type":"string","const":""}]}`                                                                                                                                       |
| `redirect_to_cpu`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                               |
| `copy_to_cpu`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                               |
| `mirror`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                               |
| `rate`               | No       | `{"anyOf":[{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 4294967295."},{"type":"string","pattern":"^\\d+[kMG]$"}],"description":"Rate limit in bits per second, 0..4294967295."},{"type":"string","const":""}]}` |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                               |

## remove_switch_rule

**Remove Switch Chip ACL Rule** · Risk: **destructive**

Permanently deletes a hardware switch ACL/redirect rule (`/interface ethernet switch rule remove`) by `.id`. Performs an existence check first and returns an error if the rule is not found. `rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). To keep the rule but stop it from matching use disable_switch_rule instead. For removing software firewall rules use remove_filter_rule.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## enable_switch_rule

**Enable Switch Chip ACL Rule** · Risk: **write-idempotent**

Re-enables a previously disabled hardware switch ACL/redirect rule (`/interface ethernet switch rule set … disabled=no`). Use this to activate a rule without recreating it. `rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). To deactivate a rule without deleting it use disable_switch_rule; to permanently delete use remove_switch_rule. Returns the updated rule's full detail.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## disable_switch_rule

**Disable Switch Chip ACL Rule** · Risk: **write-idempotent**

Deactivates a hardware switch ACL/redirect rule without deleting it (`/interface ethernet switch rule set … disabled=yes`). Use this to temporarily suspend a rule's match/action while preserving its configuration. `rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). To reactivate the rule use enable_switch_rule; to permanently delete use remove_switch_rule. Returns the updated rule's full detail.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## manage_switch_vlan

**Manage switch vlan** · Risk: **dangerous**

Manage switch-chip VLAN membership. Add requires ports and vlan_id. On rbswitch/oldswitch also specify switch and optionally independent_learning. On CRS1xx/2xx omit switch and use svl, learn, flood or qos_group. Confirm management reachability first. (/interface ethernet switch vlan manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter              | Required | Definition                                                                                                                                                                        |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`            | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `switch`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `ports`                | No       | Comma-separated switch ports. Review access to the management VLAN first. `{"type":"string","maxLength":4096}`                                                                    |
| `vlan_id`              | No       | Use 1..4094 on CRS. IDs 0 and 4095 require the switch-specific VLAN table. `{"type":"integer","minimum":0,"maximum":4095}`                                                        |
| `independent_learning` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `svl`                  | No       | Share MAC learning across VLANs on CRS. `{"type":"boolean"}`                                                                                                                      |
| `learn`                | No       | Enable source MAC learning for this VLAN. `{"type":"boolean"}`                                                                                                                    |
| `flood`                | No       | Force flooding within the VLAN, ignoring destination MAC lookup. Review isolation and capacity first. `{"type":"boolean"}`                                                        |
| `qos_group`            | No       | CRS QoS group name or none. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                           |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                               |
| `action`               | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`                   | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`              | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`               | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## manage_switch_host

**Manage switch host** · Risk: **dangerous**

Manage explicit switch host entries on supported chips. Add requires switch, ports and mac_address. (/interface ethernet switch host manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter            | Required | Definition                                                                                                                                                                                                                                                                     |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy_from`          | No       | Copy a static host. Set mirror, copy_to_cpu, redirect_to_cpu and drop to false. Takes effect immediately. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                    |
| `switch`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                              |
| `ports`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                              |
| `vlan_id`            | No       | Static host VLAN 0..4095 or auto on chips offering automatic selection. `{"anyOf":[{"anyOf":[{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^(?:\\d+\|0x[\\da-f]+)$"}],"description":"Integer from 0 to 4095."},{"type":"string","const":"auto"}]}` |
| `mac_address`        | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                                              |
| `drop`               | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                           |
| `mirror`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                           |
| `copy_to_cpu`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                           |
| `redirect_to_cpu`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                           |
| `share_vlan_learned` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                           |
| `action`             | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                                                                                                              |
| `id`                 | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                              |
| `confirm`            | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                                            |
| `reason`             | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                              |

## move_switch_rule

**Move a switch rule** · Risk: **destructive**

Move one switch ACL rule immediately before another. Supply two stable .id values and confirm. Checks membership and reads the resulting order back.

| Parameter     | Required | Definition                                                                                                   |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `rule_id`     | Yes      | Stable .id from a fresh device listing, never a row number `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}` |
| `destination` | Yes      | Stable .id to place the rule before `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                        |
| `confirm`     | Yes      | `{"type":"boolean"}`                                                                                         |
