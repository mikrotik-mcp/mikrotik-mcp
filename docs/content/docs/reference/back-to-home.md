---
title: "Back to Home VPN"
description: "MikroTik RouterOS v7 Back to Home WireGuard VPN users and status (`/interface back-to-home-vpn`, `/interface back-to-home-user`)."
---

## Tools

- [List Back to Home VPN Users](#list_back_to_home_users)
- [Add Back to Home VPN User](#add_back_to_home_user)
- [Update Back to Home VPN User](#update_back_to_home_user)
- [Remove Back to Home VPN User](#remove_back_to_home_user)
- [Manage back to home file](#manage_back_to_home_file)

## list_back_to_home_users

**List Back to Home VPN Users** · Risk: **read**

Lists Back to Home (BTH) WireGuard VPN users configured on RouterOS v7 (`/ip cloud back-to-home-user print detail`) along with `/ip cloud print` BTH status.

| Parameter            | Required | Definition                                                                                         |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `name_filter`        | No       | Partial username match `{"type":"string"}`                                                         |
| `include_vpn_status` | No       | Also print `/ip cloud print` (includes back-to-home-vpn state) `{"default":true,"type":"boolean"}` |

## add_back_to_home_user

**Add Back to Home VPN User** · Risk: **write**

Creates a new Back to Home VPN user (`/ip cloud back-to-home-user add`) on RouterOS v7 (requires `/ip cloud set back-to-home-vpn=enabled` on supported ARM/ARM64/Tile devices).

| Parameter   | Required | Definition                                                      |
| ----------- | -------- | --------------------------------------------------------------- |
| `name`      | Yes      | Username / device label `{"type":"string"}`                     |
| `allow_lan` | No       | Allow access to LAN subnets `{"default":true,"type":"boolean"}` |
| `expires`   | No       | Optional expiry date/time `{"type":"string"}`                   |
| `comment`   | No       | `{"type":"string"}`                                             |
| `disabled`  | No       | `{"default":false,"type":"boolean"}`                            |

## update_back_to_home_user

**Update Back to Home VPN User** · Risk: **write-idempotent**

Modifies an existing Back to Home VPN user (`/ip cloud back-to-home-user set [find name=...]`). Supports `unset`.

| Parameter   | Required | Definition                                                                                                                                                                                                                                                   |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`      | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `allow_lan` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `expires`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`     | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_back_to_home_user

**Remove Back to Home VPN User** · Risk: **destructive**

Revokes and removes a Back to Home VPN user (`/ip cloud back-to-home-user remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## manage_back_to_home_file

**Manage back to home file** · Risk: **dangerous**

Manage a file share without returning URLs. Add requires a relative path and a finite expiry. Uploads default off. Never share credentials or backups. Confirm only after reviewing the path and access. (/ip cloud back-to-home-file manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter       | Required | Definition                                                                                                                                                                        |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`          | No       | `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                 |
| `allow_uploads` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                               |
| `expires`       | No       | `{"type":"string","pattern":"^[1-9][0-9]{0,4}[smhdw]$"}`                                                                                                                          |
| `action`        | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`            | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`       | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
