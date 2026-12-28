---
title: "GMP"
description: "Group Management Protocol (IGMP/MLD) interfaces and memberships (`/routing gmp`)."
---

## Tools

- [List GMP Interfaces](#list_gmp_interfaces)
- [List GMP Group Memberships](#list_gmp_group_memberships)
- [List configured GMP receivers](#list_gmp_entries)
- [Add gmp entry](#add_gmp_entry)
- [Update gmp entry](#update_gmp_entry)
- [Remove gmp entry](#remove_gmp_entry)

## list_gmp_interfaces

**List GMP Interfaces** · Risk: **read**

Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.

No tool-specific parameters.

## list_gmp_group_memberships

**List GMP Group Memberships** · Risk: **read**

Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.

| Parameter          | Required | Definition                                                     |
| ------------------ | -------- | -------------------------------------------------------------- |
| `interface_filter` | No       | Show only memberships on this interface `{"type":"string"}`    |
| `group_filter`     | No       | Regex match on the multicast group address `{"type":"string"}` |

## list_gmp_entries

**List configured GMP receivers** · Risk: **read**

Read local multicast joins on RouterOS v7. Returns IDs for editing configured receivers. Does not report live downstream clients.

| Parameter  | Required | Definition           |
| ---------- | -------- | -------------------- |
| `disabled` | No       | `{"type":"boolean"}` |

## add_gmp_entry

**Add gmp entry** · Risk: **dangerous**

Add a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses (/routing gmp add). Confirm the target. Refresh before retrying an unverified write.

| Parameter    | Required | Definition                                                                                                                                                                        |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `interfaces` | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `groups`     | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `sources`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `exclude`    | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                               |
| `disabled`   | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm`    | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`     | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## update_gmp_entry

**Update gmp entry** · Risk: **dangerous**

Update a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses (/routing gmp set). Confirm the target. Refresh before retrying an unverified write.

| Parameter    | Required | Definition                                                                                                                                                                                                                                                   |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `interfaces` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `groups`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `sources`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `exclude`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `id`         | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `confirm`    | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                          |
| `reason`     | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                            |

## remove_gmp_entry

**Remove gmp entry** · Risk: **dangerous**

Remove a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses (/routing gmp remove). Confirm the target. Refresh before retrying an unverified write.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm` | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
