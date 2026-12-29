---
title: "ZeroTier SD-WAN"
description: "ZeroTier instances, network interfaces, peers, and self-hosted controller (`/zerotier`)."
---

## Tools

- [List ZeroTier Instances, Interfaces & Peers](#list_zerotier)
- [Update ZeroTier Instance](#update_zerotier_instance)
- [Add ZeroTier Network Interface](#add_zerotier_interface)
- [Update ZeroTier Interface](#update_zerotier_interface)
- [Remove ZeroTier Interface](#remove_zerotier_interface)
- [List ZeroTier Self-Hosted Controller & Members](#list_zerotier_controller)
- [Change one ZeroTier controller member](#manage_zerotier_member)
- [Manage zerotier controller](#manage_zerotier_controller)
- [Manage zerotier peer hint](#manage_zerotier_peer_hint)

## list_zerotier

**List ZeroTier Instances, Interfaces & Peers** · Risk: **read**

Inspects ZeroTier SD-WAN configuration and runtime state on RouterOS v7 (`/zerotier print` with public fields and row IDs, `/zerotier interface print detail`, and optionally `/zerotier peer print`). Requires the `zerotier` extra package (ARM/ARM64).

| Parameter       | Required | Definition                          |
| --------------- | -------- | ----------------------------------- |
| `include_peers` | No       | `{"default":true,"type":"boolean"}` |

## update_zerotier_instance

**Update ZeroTier Instance** · Risk: **write-idempotent**

Tune one uniquely named ZeroTier instance by verified ID. Set port=0 for automatic selection. To replace a disabled instance identity, supply disabled=true, confirm_identity_id and zerotier_identity_secret separately from ordinary changes. This changes the node address. Keep the original node offline.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                   |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new_name`                 | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                         |
| `name`                     | No       | ZeroTier instance name (default: 'zt1') `{"default":"zt1","type":"string"}`                                                                                                                                                                                  |
| `port`                     | No       | Unique UDP port, or 0 for automatic assignment. `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                             |
| `zerotier_identity_secret` | No       | Restore a complete ZeroTier identity only on a disabled instance. Includes private key material. Use a trusted client and keep the original node offline. `{"type":"string","pattern":"^[a-fA-F0-9]{10}:0:[a-fA-F0-9]{128}:[a-fA-F0-9]{128}$"}`              |
| `confirm_identity_id`      | No       | For identity restoration only. Repeat the disabled instance .id from list_zerotier. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                        |
| `interfaces`               | No       | Interface list or 'all' `{"type":"string"}`                                                                                                                                                                                                                  |
| `backup_priorities`        | No       | Comma-separated interface:priority pairs, e.g. ether1:1,ether2:2. An empty string clears the list. `{"type":"string"}`                                                                                                                                       |
| `route_distance`           | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                               |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## add_zerotier_interface

**Add ZeroTier Network Interface** · Risk: **write**

Joins a ZeroTier 16-hex-digit network (`/zerotier interface add`) on an existing ZeroTier instance.

| Parameter               | Required | Definition                                                                                                                                            |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy by stable .id on add only. Supply disabled=true and review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `arp_timeout`           | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                 |
| `disable_running_check` | No       | `{"type":"boolean"}`                                                                                                                                  |
| `name`                  | Yes      | Interface name, e.g. 'zerotier1' `{"type":"string","pattern":"^\\S+$"}`                                                                               |
| `instance`              | No       | ZeroTier instance name `{"default":"zt1","type":"string"}`                                                                                            |
| `network`               | Yes      | 16-character hex ZeroTier network ID `{"type":"string","pattern":"^[a-fA-F0-9]{16}$"}`                                                                |
| `allow_default`         | No       | Accept default route from ZeroTier `{"type":"boolean"}`                                                                                               |
| `allow_global`          | No       | Accept global IP routes `{"type":"boolean"}`                                                                                                          |
| `allow_managed`         | No       | Accept managed IPs and routes. Defaults to true for new interfaces and inherits for copies. `{"type":"boolean"}`                                      |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                   |
| `disabled`              | No       | `{"default":false,"type":"boolean"}`                                                                                                                  |

## update_zerotier_interface

**Update ZeroTier Interface** · Risk: **write-idempotent**

Updates a ZeroTier network interface (`/zerotier interface set [find name=...]`). Supports `unset`.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `instance`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `network`               | No       | `{"type":"string","pattern":"^[a-fA-F0-9]{16}$"}`                                                                                                                                                                                                            |
| `arp_timeout`           | No       | Use auto or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                        |
| `disable_running_check` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `name`                  | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`              | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `allow_default`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `allow_global`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `allow_managed`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_zerotier_interface

**Remove ZeroTier Interface** · Risk: **destructive**

Leaves and deletes a ZeroTier network interface (`/zerotier interface remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## list_zerotier_controller

**List ZeroTier Self-Hosted Controller & Members** · Risk: **read**

Lists self-hosted ZeroTier controller networks and authorized members with stable member IDs. Filter members by controller name or row ID.

| Parameter        | Required | Definition          |
| ---------------- | -------- | ------------------- |
| `network_filter` | No       | `{"type":"string"}` |

## manage_zerotier_member

**Change one ZeroTier controller member** · Risk: **dangerous**

Authorize or deauthorize a single existing ZeroTier member. Confirm the network ID and the 10-digit ZeroTier node address after checking list_zerotier_controller. May grant or interrupt network access.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `network`        | Yes      | `{"type":"string","pattern":"^[a-fA-F0-9]{16}$"}`                                                                                                                                 |
| `address`        | Yes      | `{"type":"string","pattern":"^[0-9a-fA-F]{10}$"}`                                                                                                                                 |
| `authorized`     | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm_target` | Yes      | Repeat authorize or revoke, network ID and node address separated by spaces. `{"type":"string"}`                                                                                  |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## manage_zerotier_controller

**Manage zerotier controller** · Risk: **dangerous**

Manage a ZeroTier controller network. Creation requires name and instance. Explicitly review network privacy and routes. (/zerotier controller manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy by stable .id on add only. Supply disabled=true and review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                             |
| `instance`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `name`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `network`         | No       | `{"type":"string","pattern":"^[a-fA-F0-9]{16}$"}`                                                                                                                                 |
| `ip_range`        | No       | IPv4 address or range. Empty clears the pool. `{"type":"string"}`                                                                                                                 |
| `ip6_range`       | No       | IPv6 address or range. Empty clears the pool. `{"type":"string"}`                                                                                                                 |
| `ip6_rfc4193`     | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `ip6_6plane`      | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `routes`          | No       | Comma-separated destinations, optionally followed by @gateway. Use an empty string to clear all routes. `{"type":"string"}`                                                       |
| `mtu`             | No       | RouterOS stores an unsigned 32-bit MTU. Choose a size supported by all network members. `{"type":"integer","minimum":0,"maximum":4294967295}`                                     |
| `broadcast`       | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `multicast_limit` | No       | Maximum multicast recipients, 0 to 4294967295. `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                              |
| `private`         | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                               |
| `action`          | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`              | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`         | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## manage_zerotier_peer_hint

**Manage zerotier peer hint** · Risk: **dangerous**

Manage a peer hint with a public identity and address/port list. Private identity material is not accepted. (/zerotier peer hint manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter   | Required | Definition                                                                                                                                                                        |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Copy by stable .id on add only. Supply disabled=true and review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                             |
| `identity`  | No       | Public ZeroTier identity only. Do not include the private component. `{"type":"string","pattern":"^[a-fA-F0-9]{10}:0:[a-fA-F0-9]+$"}`                                             |
| `instance`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `addresses` | No       | IP/port pairs separated by commas, e.g. 192.0.2.1/9993,2001:db8::1/9993. `{"type":"string","minLength":1}`                                                                        |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                               |
| `action`    | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`        | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`   | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`    | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
