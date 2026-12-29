---
title: "SMB, TFTP & Media"
description: "SMB file sharing, TFTP provisioning server, and DLNA media server (`/ip smb|tftp|media`)."
---

## Tools

- [Get IP SMB Server Settings, Shares & Users](#get_smb_settings)
- [Update IP SMB Server Settings](#update_smb_settings)
- [Add SMB Share](#add_smb_share)
- [Remove SMB Share](#remove_smb_share)
- [List TFTP Server Rules](#list_tftp_rules)
- [Add TFTP Server Rule](#add_tftp_rule)
- [Remove TFTP Server Rule](#remove_tftp_rule)
- [Get DLNA Media Server Settings & Shares](#get_media_settings)
- [Update DLNA Media Server Settings](#update_media_settings)
- [Add media share](#add_media_share)
- [Update media share](#update_media_share)
- [Remove media share](#remove_media_share)

## get_smb_settings

**Get IP SMB Server Settings, Shares & Users** · Risk: **read**

Reads MikroTik SMB file-sharing configuration (`/ip smb print`, `/ip smb shares print detail`, selected user fields and stable IDs from `/ip smb users print`).

No tool-specific parameters.

## update_smb_settings

**Update IP SMB Server Settings** · Risk: **write-idempotent**

Configures global SMB server settings (`/ip smb set`) — enable/disable, domain, interfaces, comment.

| Parameter    | Required | Definition                                                                 |
| ------------ | -------- | -------------------------------------------------------------------------- |
| `enabled`    | No       | `{"type":"string","enum":["yes","no","auto"]}`                             |
| `domain`     | No       | Workgroup / SMB domain name `{"type":"string","minLength":1}`              |
| `interfaces` | No       | Comma-separated interface names or 'all' `{"type":"string","minLength":1}` |
| `comment`    | No       | `{"type":"string","minLength":1}`                                          |

## add_smb_share

**Add SMB Share** · Risk: **write**

Creates an SMB network share (`/ip smb shares add`) exposing a router disk/directory.

| Parameter            | Required | Definition                                                                                                                                              |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`          | No       | Copy by stable .id. Copies are staged disabled. Review inherited access restrictions before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `name`               | Yes      | Share name `{"type":"string"}`                                                                                                                          |
| `directory`          | Yes      | Directory path on router/USB disk, e.g. 'usb1/share' `{"type":"string"}`                                                                                |
| `valid_users`        | No       | Comma-separated allowed SMB users `{"type":"string"}`                                                                                                   |
| `read_only`          | No       | `{"type":"boolean"}`                                                                                                                                    |
| `require_encryption` | No       | `{"type":"boolean"}`                                                                                                                                    |
| `invalid_users`      | No       | `{"type":"string","minLength":1}`                                                                                                                       |
| `max_sessions`       | No       | Legacy SMB shares only `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                      |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                     |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                    |

## remove_smb_share

**Remove SMB Share** · Risk: **destructive**

Deletes an SMB share definition (`/ip smb shares remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## list_tftp_rules

**List TFTP Server Rules** · Risk: **read**

Lists TFTP server access/mapping rules (`/ip tftp print detail`).

No tool-specific parameters.

## add_tftp_rule

**Add TFTP Server Rule** · Risk: **write**

Adds a TFTP file-serving rule (`/ip tftp add`) for PXE boot or device provisioning.

| Parameter             | Required | Definition                                                                                                                                              |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`           | No       | Copy by stable .id. Copies are staged disabled. Review inherited access restrictions before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `place_before`        | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                          |
| `req_filename`        | Yes      | Requested filename regex, e.g. '.*' or 'pxelinux.0' `{"type":"string"}`                                                                                 |
| `real_filename`       | Yes      | Actual path on router storage `{"type":"string"}`                                                                                                       |
| `ip_addresses`        | No       | Allowed client IP/CIDR `{"type":"string"}`                                                                                                              |
| `allow`               | No       | `{"type":"boolean"}`                                                                                                                                    |
| `read_only`           | No       | `{"type":"boolean"}`                                                                                                                                    |
| `allow_overwrite`     | No       | Allow uploads to replace existing files on a writable rule `{"type":"boolean"}`                                                                         |
| `allow_rollover`      | No       | `{"type":"boolean"}`                                                                                                                                    |
| `reading_window_size` | No       | `{"type":"string","enum":["none","pipelining"]}`                                                                                                        |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                     |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                    |

## remove_tftp_rule

**Remove TFTP Server Rule** · Risk: **destructive**

Removes a TFTP rule by `.id` (`/ip tftp remove`).

| Parameter | Required | Definition                                                  |
| --------- | -------- | ----------------------------------------------------------- |
| `rule_id` | Yes      | Rule ID from list_tftp_rules, e.g. '*1' `{"type":"string"}` |

## get_media_settings

**Get DLNA Media Server Settings & Shares** · Risk: **read**

Reads DLNA media server settings and shared directories (`/ip media settings print` and `/ip media print`).

No tool-specific parameters.

## update_media_settings

**Update DLNA Media Server Settings** · Risk: **write-idempotent**

Configure DLNA media settings. RouterOS 7.17 supports thumbnails here. Enable or disable individual shares using update_media_share.

| Parameter    | Required | Definition                                                                      |
| ------------ | -------- | ------------------------------------------------------------------------------- |
| `enabled`    | No       | `{"type":"boolean"}`                                                            |
| `interface`  | No       | `{"type":"string"}`                                                             |
| `thumbnails` | No       | Thumbnail storage path. An empty string clears the setting. `{"type":"string"}` |

## add_media_share

**Add media share** · Risk: **dangerous**

Add one DLNA share. Review the directory, local interface and permitted client before confirming (/ip media add). Confirm the target. Refresh before retrying an unverified write.

| Parameter          | Required | Definition                                                                                                                                                                        |
| ------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`        | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `path`             | Yes      | `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                 |
| `interface`        | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `friendly_name`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `allowed_ip`       | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `allowed_hostname` | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `disabled`         | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm`          | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## update_media_share

**Update media share** · Risk: **dangerous**

Update one DLNA share. Review the directory, local interface and permitted client before confirming (/ip media set). Confirm the target. Refresh before retrying an unverified write.

| Parameter          | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path`             | No       | `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                                                                                            |
| `interface`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `friendly_name`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `allowed_ip`       | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `allowed_hostname` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `disabled`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`            | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `id`               | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `confirm`          | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                          |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                            |

## remove_media_share

**Remove media share** · Risk: **dangerous**

Remove one DLNA share. Review the directory, local interface and permitted client before confirming (/ip media remove). Confirm the target. Refresh before retrying an unverified write.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm` | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
