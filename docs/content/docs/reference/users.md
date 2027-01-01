---
title: "Users"
description: "Users, groups, active sessions and SSH keys (`/user`)."
---

## Tools

- [Add Local User Account](#add_user)
- [List Local User Accounts](#list_users)
- [Get Local User Account Details](#get_user)
- [Update Local User Account](#update_user)
- [Remove Local User Account](#remove_user)
- [Disable Local User Account](#disable_user)
- [Enable Local User Account](#enable_user)
- [Add User Group](#add_user_group)
- [List User Groups](#list_user_groups)
- [Get User Group Details](#get_user_group)
- [Update User Group](#update_user_group)
- [Remove User Group](#remove_user_group)
- [List Active User Sessions](#get_active_users)
- [Disconnect Active User Session](#disconnect_user)
- [Export User Configuration to File](#export_user_config)
- [Assign an OpenSSH Public Key to a User](#add_user_ssh_key)
- [Import SSH Public Key for User](#set_user_ssh_keys)
- [List User SSH Keys](#list_user_ssh_keys)
- [Remove User SSH Key](#remove_user_ssh_key)
- [Get Router User AAA / RADIUS Settings](#get_user_aaa)
- [Update Router User AAA / RADIUS Settings](#update_user_aaa)
- [Expire a local password or import a user-owned SSH key](#maintain_router_user)
- [Pin a verified Ed25519 host key for router SSH clients](#pin_router_ssh_host)

## add_user

**Add Local User Account** · Risk: **write**

Create a local user account (`/user add`) — grants interactive access to the router via SSH, Winbox, web, telnet, or API. The `group` parameter (default: `read`) sets permissions; built-in groups are `read`, `write`, `full`; use `add_user_group` to create custom groups. Use `address` to restrict login to a specific IP/subnet. For PPP/dial-in credentials use `create_ppp_secret` instead. Copies return the verified account ID. Other creations return account details.

| Parameter            | Required | Definition                                                                                                                                                                                                |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inactivity_policy`  | No       | `{"type":"string","enum":["none","logout","lockscreen"]}`                                                                                                                                                 |
| `inactivity_timeout` | No       | Console idle timeout from 1m through 1d. Accepts whole milliseconds, e.g. 60.5s, 60000ms or 00:01:00. `{"type":"string"}`                                                                                 |
| `name`               | Yes      | `{"type":"string"}`                                                                                                                                                                                       |
| `password`           | Yes      | `{"type":"string"}`                                                                                                                                                                                       |
| `group`              | No       | Exact group. Defaults to read for ordinary creation. Required when copying. `{"type":"string"}`                                                                                                           |
| `copy_from`          | No       | Local .id from list_users with show_ids. Requires disabled=true, a new password, group and name. Omitted address and inactivity settings are inherited. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `address`            | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `disabled`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                      |

## list_users

**List Local User Accounts** · Risk: **read**

List local router user accounts (`/user print`) — shows each account's group, address restriction, and enabled/disabled state. Supports optional filters: `name_filter` (name substring match), `group_filter` (exact group name), `disabled_only`. Use active_only for accounts with at least one local (non-RADIUS) session. Passwords are redacted from output. For currently logged-in sessions use `get_active_users`. For PPP dial-in secrets use `create_ppp_secret`.

| Parameter       | Required | Definition                                                    |
| --------------- | -------- | ------------------------------------------------------------- |
| `show_ids`      | No       | Include stable .id values for copy_from. `{"type":"boolean"}` |
| `name_filter`   | No       | `{"type":"string"}`                                           |
| `group_filter`  | No       | `{"type":"string"}`                                           |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}`                          |
| `active_only`   | No       | `{"default":false,"type":"boolean"}`                          |

## get_user

**Get Local User Account Details** · Risk: **read**

Fetch full detail for a single local user account (`/user print detail where name=...`). Identified by login `name`. Passwords are redacted from output. For all accounts use `list_users`; for currently active sessions use `get_active_users`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_user

**Update Local User Account** · Risk: **destructive**

Modify one local account by exact name and verify its stable ID after /user set. Set `password`, `group`, allowed source `address` (pass empty string to remove address restriction), `comment`, or `disabled` state. RouterOS can refuse `new_name` on an existing account. For toggling enabled/disabled state only, prefer `enable_user` or `disable_user`. Returns the updated user detail with passwords redacted.

| Parameter            | Required | Definition                                                                                                                |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `inactivity_policy`  | No       | `{"type":"string","enum":["none","logout","lockscreen"]}`                                                                 |
| `inactivity_timeout` | No       | Console idle timeout from 1m through 1d. Accepts whole milliseconds, e.g. 60.5s, 60000ms or 00:01:00. `{"type":"string"}` |
| `name`               | Yes      | `{"type":"string"}`                                                                                                       |
| `new_name`           | No       | `{"type":"string"}`                                                                                                       |
| `password`           | No       | `{"type":"string","minLength":1}`                                                                                         |
| `group`              | No       | Exact local group name. Use list_user_groups to check available permissions. `{"type":"string","minLength":1}`            |
| `address`            | No       | `{"type":"string"}`                                                                                                       |
| `comment`            | No       | `{"type":"string"}`                                                                                                       |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                      |

## remove_user

**Remove Local User Account** · Risk: **destructive**

Permanently delete a local user account (`/user remove [find name=...]`). Refuses to remove the built-in `admin` account. Verifies the user exists before removing. To temporarily block access without deleting use `disable_user`. To end a live session without deleting the account use `disconnect_user`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_user

**Disable Local User Account** · Risk: **destructive**

Disable one local user by exact name and verify disabled=yes, preventing new logins without deleting the account. To re-enable use `enable_user`. For a full attribute update use `update_user`. To permanently delete the account use `remove_user`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## enable_user

**Enable Local User Account** · Risk: **write-idempotent**

Re-enable one local user by exact name and verify disabled=no. To disable use `disable_user`. For a full attribute update use `update_user`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## add_user_group

**Add User Group** · Risk: **write**

Create a custom user group (`/user group add`) that defines a named permission policy for router access. List permissions individually. Prefix a permission with ! to deny it. Unlisted permissions are denied. Omitting policy grants no permissions. The built-in groups (`read`, `write`, `full`) already exist on the device; this tool does not guard against those names — attempting to create a group with a duplicate name will be rejected by the device. Assign users to the new group via `add_user` or `update_user`. Copies return the verified group ID. Other creations return group details.

| Parameter   | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`      | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `copy_from` | No       | Group .id from list_user_groups with show_ids. Copies skin and comment unless overridden. Supply all desired grants. No grants by default. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                                                     |
| `policy`    | No       | Permissions to grant. Unlisted rights are denied. Prefix a permission with ! to deny explicitly. dude and tikapp are legacy names. `{"default":[],"type":"array","items":{"type":"string","enum":["local","!local","telnet","!telnet","ssh","!ssh","ftp","!ftp","reboot","!reboot","read","!read","write","!write","policy","!policy","test","!test","winbox","!winbox","password","!password","web","!web","sniff","!sniff","sensitive","!sensitive","api","!api","romon","!romon","rest-api","!rest-api","dude","!dude","tikapp","!tikapp"]}}` |
| `skin`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## list_user_groups

**List User Groups** · Risk: **read**

List all user groups (`/user group print`), including built-in groups (`read`, `write`, `full`) and custom ones, showing their policy sets. Supports optional filters: `name_filter` (name substring), `policy_filter` (policy substring). To see individual user accounts use `list_users`; to see which users belong to a specific group use `list_users` with `group_filter`.

| Parameter       | Required | Definition                                                    |
| --------------- | -------- | ------------------------------------------------------------- |
| `show_ids`      | No       | Include stable .id values for copy_from. `{"type":"boolean"}` |
| `name_filter`   | No       | `{"type":"string"}`                                           |
| `policy_filter` | No       | `{"type":"string"}`                                           |

## get_user_group

**Get User Group Details** · Risk: **read**

Fetch full detail for a single user group (`/user group print detail where name=...`), showing its complete policy list and skin setting. For all groups use `list_user_groups`. To see which users belong to this group use `list_users` with `group_filter`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_user_group

**Update User Group** · Risk: **write-idempotent**

Modify one custom user group by exact name and verify its stable ID after /user group set. Can change group name (`new_name`), `policy` list, `skin`, or `comment`. Refuses to modify built-in groups (`read`, `write`, `full`). Only the listed permissions change. For example, ["read","!write"] grants read and revokes write. Omitted rights are preserved. Returns the updated group detail.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `new_name` | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `policy`   | No       | Changes only. Prefix with ! to revoke. Unlisted rights stay unchanged. dude and tikapp are legacy names. `{"minItems":1,"type":"array","items":{"type":"string","enum":["local","!local","telnet","!telnet","ssh","!ssh","ftp","!ftp","reboot","!reboot","read","!read","write","!write","policy","!policy","test","!test","winbox","!winbox","password","!password","web","!web","sniff","!sniff","sensitive","!sensitive","api","!api","romon","!romon","rest-api","!rest-api","dude","!dude","tikapp","!tikapp"]}}` |
| `skin`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `comment`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## remove_user_group

**Remove User Group** · Risk: **destructive**

Delete a custom user group (`/user group remove [find name=...]`). Refuses to remove built-in groups (`read`, `write`, `full`). Checks that no users are currently assigned to the group — reassign or remove those users first via `update_user` or `remove_user`. To remove individual user accounts use `remove_user`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## get_active_users

**List Active User Sessions** · Risk: **read**

List currently logged-in user sessions (`/user active print`), showing who is connected right now via SSH, Winbox, web, telnet, or API, with source address and session start time. Filter by exact name, group, address, via, radius, by_romon, when or user_id. Set detail to include group, RADIUS status and RoMON origin. For the full account list use `list_users`. To forcibly end a session use `disconnect_user` with the `.id` from this output.

| Parameter  | Required | Definition                                                                                                                                                                                                                |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | No       | Exact logged-in account name. `{"type":"string","minLength":1}`                                                                                                                                                           |
| `group`    | No       | Exact user group. `{"type":"string","minLength":1}`                                                                                                                                                                       |
| `address`  | No       | Exact source IP or MAC address. `{"type":"string","minLength":1}`                                                                                                                                                         |
| `via`      | No       | `{"type":"string","enum":["unknown","winbox","console","telnet","ftp","web","ssh","mac-telnet","bandwidth-test","api","romon","rest-api"]}`                                                                               |
| `radius`   | No       | Select RADIUS logins or local logins. `{"type":"boolean"}`                                                                                                                                                                |
| `user_id`  | No       | Session .id from /user active, independent of MAC server row IDs. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                       |
| `when`     | No       | Exact session start time as printed by this router. `{"type":"string","minLength":1}`                                                                                                                                     |
| `by_romon` | No       | Select sessions by RoMON origin. Use true, false or the exact agent MAC. `{"anyOf":[{"type":"boolean"},{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}]}` |
| `detail`   | No       | Include group, radius and by-romon in each row. `{"default":false,"type":"boolean"}`                                                                                                                                      |

## disconnect_user

**Disconnect Active User Session** · Risk: **destructive**

End one active session. Omit method to select remove on RouterOS 7.20+ or request-logout on older supported builds. Supply .id, address and when from get_active_users. Skips changed sessions and protects all sessions of the MCP management account. Does NOT delete the user account — to delete the account use `remove_user`. To prevent future logins without deleting use `disable_user`.

| Parameter          | Required | Definition                                                                                                                                                  |
| ------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`          | Yes      | `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                           |
| `method`           | No       | Pin the exact RouterOS command. Omit to use the device version. No fallback disconnect is attempted. `{"type":"string","enum":["request-logout","remove"]}` |
| `expected_address` | Yes      | `{"type":"string","minLength":1}`                                                                                                                           |
| `expected_when`    | Yes      | `{"type":"string","minLength":1}`                                                                                                                           |

## export_user_config

**Export User Configuration to File** · Risk: **write**

Export the router's user accounts and user-group configuration as a RouterOS script (`/user export file=<filename>`). The file is saved on the router's flash storage as `<filename>.rsc`. If `filename` is omitted, defaults to `user_config`. The exported script can be used to restore user accounts on another device.

| Parameter  | Required | Definition          |
| ---------- | -------- | ------------------- |
| `filename` | No       | `{"type":"string"}` |

## add_user_ssh_key

**Assign an OpenSSH Public Key to a User** · Risk: **dangerous**

Use /user ssh-keys add for one OpenSSH public line. Omit confirm_target to preview the device, username and SHA256 fingerprint locally. Verify them independently and repeat the target to apply. With copy_from, confirm the source ID too and supply a fresh public key. Use set_user_ssh_keys for files. Adding a key can disable password login for this user. Verify alternate management access first.

| Parameter        | Required | Definition                                                                                                                                                                               |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `username`       | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                        |
| `copy_from`      | No       | Stable source .id from list_user_ssh_keys. Inherit info and comment unless overridden. Requires a new public key unused on the router. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `key`            | Yes      | Single public OpenSSH RSA, Ed25519 or ECDSA line. No private keys or PEM. `{"type":"string","maxLength":16384}`                                                                          |
| `info`           | No       | Key label. An inline key's trailing comment takes precedence. For file imports the explicit label takes precedence. `{"type":"string"}`                                                  |
| `comment`        | No       | `{"type":"string"}`                                                                                                                                                                      |
| `confirm_target` | No       | Repeat the exact target from the preview, including the source ID when copying. `{"type":"string"}`                                                                                      |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`        |

## set_user_ssh_keys

**Import SSH Public Key for User** · Risk: **dangerous**

Import a public key file already on the router with /user ssh-keys import. RouterOS may delete the source file. Use add_user_ssh_key for a single OpenSSH line. Adding a key can disable password login for this user. Verify alternate management access first.

| Parameter  | Required | Definition                                                                                                                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `key_file` | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `info`     | No       | Key label. An inline key's trailing comment takes precedence. For file imports the explicit label takes precedence. `{"type":"string"}`                                           |
| `reason`   | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## list_user_ssh_keys

**List User SSH Keys** · Risk: **read**

List public SSH key metadata and stable .id values for one username. Use key_id from this listing with remove_user_ssh_key.

| Parameter  | Required | Definition                        |
| ---------- | -------- | --------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1}` |

## remove_user_ssh_key

**Remove User SSH Key** · Risk: **destructive**

Remove one public SSH key by stable .id from list_user_ssh_keys. Confirm alternate access before removing the last working key. Checks the ID before and after removal.

| Parameter | Required | Definition                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------- |
| `key_id`  | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## get_user_aaa

**Get Router User AAA / RADIUS Settings** · Risk: **read**

Reads global router login AAA/RADIUS settings (`/user aaa print`) — whether router administrators authenticate via RADIUS (`use-radius`), accounting, default group, and excluded groups. For PPP client AAA use get_ppp_aaa.

No tool-specific parameters.

## update_user_aaa

**Update Router User AAA / RADIUS Settings** · Risk: **write-idempotent**

Updates router administrator AAA/RADIUS settings (`/user aaa set`) — toggle RADIUS authentication (`use_radius`), accounting, `default_group`, `exclude_groups`, and `interim_update`.

| Parameter        | Required | Definition                                                                                   |
| ---------------- | -------- | -------------------------------------------------------------------------------------------- |
| `use_radius`     | No       | Authenticate router admin logins via RADIUS `{"type":"boolean"}`                             |
| `accounting`     | No       | Send RADIUS accounting for admin logins `{"type":"boolean"}`                                 |
| `default_group`  | No       | Fallback user group for RADIUS users (e.g. 'read', 'full') `{"type":"string","minLength":1}` |
| `exclude_groups` | No       | Comma-separated local groups excluded from RADIUS `{"type":"string"}`                        |
| `interim_update` | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`          |

## maintain_router_user

**Expire a local password or import a user-owned SSH key** · Risk: **dangerous**

Expire one local password, or import a trusted private SSH key for outbound connections. Confirm the account ID and name. Use import-private-key with an encrypted PKCS#8 file and passphrase, or explicitly import-unencrypted-key for a local PKCS#1 RSA or PKCS#8 file. RouterOS may delete the source file. Verify ownership and independent admin access first.

| Parameter          | Required | Definition                                                                                                                                                                                         |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`           | Yes      | `{"type":"string","enum":["expire-password","import-private-key","import-unencrypted-key"]}`                                                                                                       |
| `id`               | Yes      | `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                  |
| `user`             | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_.@-]{1,64}$"}`                                                                                                                                            |
| `private_key_file` | No       | Root filename, for example id_rsa or client.pem. RouterOS can delete it on import. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[A-Za-z0-9_-](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$"}` |
| `file`             | No       | Legacy alias for private_key_file. Specify only one. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[A-Za-z0-9_-](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$"}`                               |
| `info`             | No       | Label for an imported key. `{"type":"string"}`                                                                                                                                                     |
| `passphrase`       | No       | `{"type":"string","minLength":1,"maxLength":512}`                                                                                                                                                  |
| `confirm_target`   | Yes      | Repeat action, ID, username and applicable filename separated by spaces. `{"type":"string"}`                                                                                                       |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                  |

## pin_router_ssh_host

**Pin a verified Ed25519 host key for router SSH clients** · Risk: **dangerous**

Add a public Ed25519 host key to RouterOS known hosts for one IPv4 or IPv6 address. Obtain the expected SHA256 fingerprint independently from the host owner. Never replaces existing pins or changes local account keys.

| Parameter              | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`            | No       | Copy metadata from this stable .id. Supply the new host, public key and independently verified fingerprint. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `host`                 | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `public_key`           | Yes      | `{"type":"string","pattern":"^ssh-ed25519 [A-Za-z0-9+/]{68}$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `expected_fingerprint` | Yes      | `{"type":"string","pattern":"^SHA256:[A-Za-z0-9+/]{43}=?$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `confirm_host`         | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reason`               | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
