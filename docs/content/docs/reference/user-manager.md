---
title: "User Manager"
description: "Built-in RADIUS server: users, profiles, routers (NAS), limitations, sessions (`/user-manager`)."
---

## Tools

- [Get User Manager Global Settings](#get_user_manager_settings)
- [Set User Manager Global Settings](#set_user_manager_settings)
- [List User Manager Authentication Groups](#list_user_manager_user_groups)
- [Add User Manager RADIUS User](#add_user_manager_user)
- [List User Manager RADIUS Users](#list_user_manager_users)
- [Get User Manager RADIUS User Detail](#get_user_manager_user)
- [Update User Manager RADIUS User](#update_user_manager_user)
- [Remove User Manager RADIUS User](#remove_user_manager_user)
- [Add User Manager Service Profile](#add_user_manager_profile)
- [List User Manager Service Profiles](#list_user_manager_profiles)
- [Remove User Manager Service Profile](#remove_user_manager_profile)
- [Assign Service Profile to User Manager User](#assign_user_manager_profile)
- [Unassign one User Manager profile](#unassign_user_manager_profile)
- [List User Manager User-Profile Assignments](#list_user_manager_user_profiles)
- [Provision a User Manager NAS with a Private Secret File](#provision_user_manager_router_secret)
- [Add User Manager RADIUS Client (Router/NAS)](#add_user_manager_router)
- [List User Manager RADIUS Clients (Routers/NAS)](#list_user_manager_routers)
- [Monitor User Manager NAS Request Counters](#monitor_user_manager_router)
- [Remove User Manager RADIUS Client (Router/NAS)](#remove_user_manager_router)
- [Add User Manager Limitation Template](#add_user_manager_limitation)
- [List User Manager Limitation Templates](#list_user_manager_limitations)
- [Remove User Manager Limitation Template](#remove_user_manager_limitation)
- [List User Manager Accounting Sessions](#list_user_manager_sessions)
- [Copy a Closed User Manager Accounting Record](#copy_user_manager_session)
- [List User Manager Profile Limitations](#list_user_manager_profile_limitations)
- [Link a User Manager Limitation to a Profile](#add_user_manager_profile_limitation)
- [Back up the User Manager database](#save_user_manager_database)
- [Prepare a User Manager report, voucher or batch of accounts](#prepare_user_manager_output)
- [Update user manager profile](#update_user_manager_profile)
- [Update user manager limitation](#update_user_manager_limitation)
- [Update user manager router](#update_user_manager_router)

## get_user_manager_settings

**Get User Manager Global Settings** · Risk: **read**

Reads the global User Manager daemon configuration (`/user-manager print`) — the top-level `enabled` flag, TLS certificate, and whether the profile/payment subsystem is active (`use-profiles`). Use this to inspect whether the built-in RADIUS server is running before calling any other user-manager tools. Returns the current settings block, or a NOT_AVAILABLE message if the user-manager package is not installed on the device.

No tool-specific parameters.

## set_user_manager_settings

**Set User Manager Global Settings** · Risk: **write-idempotent**

Updates the global User Manager daemon configuration (`/user-manager set`) — toggle the built-in RADIUS server on/off (`enabled`), set the TLS certificate, or enable the profile/payment subsystem (`use_profiles`). Applies changes idempotently to the single global settings entry; returns the full updated settings after applying. For per-user changes use update_user_manager_user; for profile creation use add_user_manager_profile.

| Parameter              | Required | Definition                                                                          |
| ---------------------- | -------- | ----------------------------------------------------------------------------------- |
| `require_message_auth` | No       | `{"type":"string","enum":["no","yes-access-request"]}`                              |
| `enabled`              | No       | Enable or disable the User Manager server `{"type":"boolean"}`                      |
| `certificate`          | No       | TLS certificate name for RADIUS over TLS `{"type":"string"}`                        |
| `radsec_certificate`   | No       | Certificate name for RadSec (RADIUS over TLS) `{"type":"string"}`                   |
| `accounting_port`      | No       | UDP port for RADIUS accounting `{"type":"integer","minimum":1,"maximum":65535}`     |
| `authentication_port`  | No       | UDP port for RADIUS authentication `{"type":"integer","minimum":1,"maximum":65535}` |
| `use_profiles`         | No       | Enable the profile/payment subsystem `{"type":"boolean"}`                           |

## list_user_manager_user_groups

**List User Manager Authentication Groups** · Risk: **read**

Read User Manager group names and the allowed RADIUS authentication methods and offered EAP methods (such as PAP, CHAP and EAP) from /user-manager user group. Optionally select one exact group name.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | No       | `{"type":"string","minLength":1}` |

## add_user_manager_user

**Add User Manager RADIUS User** · Risk: **write**

Creates a new user in the User Manager RADIUS database (`/user-manager user add`) — for hotspot, PPP, or 802.1X authentication managed by the built-in RADIUS server. Not for local router login accounts; for those use add_user. Supply `name` and `password`; optionally set `group`, `shared_users` (max simultaneous sessions), and custom RADIUS `attributes`. Returns the created user's detail with secrets redacted.

| Parameter      | Required | Definition                                                                                                                                                                                                    |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`    | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                          |
| `name`         | Yes      | Login name for the user `{"type":"string"}`                                                                                                                                                                   |
| `password`     | Yes      | Login password for the user `{"type":"string"}`                                                                                                                                                               |
| `group`        | No       | Exact User Manager group name. `{"type":"string","minLength":1}`                                                                                                                                              |
| `shared_users` | No       | Use unlimited or 1 to 2147483647 simultaneous sessions. `{"anyOf":[{"type":"integer","minimum":1,"maximum":2147483647},{"type":"string","pattern":"^[1-9]\\d{0,9}$"},{"type":"string","const":"unlimited"}]}` |
| `attributes`   | No       | Custom RADIUS attributes `{"type":"string"}`                                                                                                                                                                  |
| `caller_id`    | No       | Caller ID the user is restricted to (e.g. MAC) `{"type":"string"}`                                                                                                                                            |
| `otp_secret`   | No       | Base32 OTP shared secret. Supply a new secret when copying an OTP user. `{"type":"string"}`                                                                                                                   |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                                                           |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                                                          |

## list_user_manager_users

**List User Manager RADIUS Users** · Risk: **read**

Returns all users in the User Manager RADIUS database (`/user-manager user print`) — the accounts that authenticate against the built-in RADIUS server for hotspot, PPP, or 802.1X. Optionally filter by partial `name_filter`. Not for local router login accounts; for those use list_users. Returns user list with secrets redacted; for full single-user detail use get_user_manager_user.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## get_user_manager_user

**Get User Manager RADIUS User Detail** · Risk: **read**

Returns full detail for a single User Manager RADIUS user (`/user-manager user print detail where name=`) — all fields including group, shared-users limit, RADIUS attributes, and status, with secrets redacted. Use when you need the complete record for one user by exact name. To browse all users use list_user_manager_users; to modify the record use update_user_manager_user. Set exists_only to verify presence or removal without fetching account data.

| Parameter     | Required | Definition                                                      |
| ------------- | -------- | --------------------------------------------------------------- |
| `name`        | Yes      | `{"type":"string"}`                                             |
| `exists_only` | No       | Return only whether this exact user exists `{"type":"boolean"}` |

## update_user_manager_user

**Update User Manager RADIUS User** · Risk: **write-idempotent**

Modifies an existing User Manager RADIUS user (`/user-manager user set` by stable ID after an exact name lookup) — change name, password, group, shared-users limit, RADIUS attributes, comment, or enabled/disabled state. Locate the user by its current `name` (from list_user_manager_users or get_user_manager_user). Returns the updated record with secrets redacted. To permanently delete the user use remove_user_manager_user.

| Parameter      | Required | Definition                                                                                                                                                                                                                                                   |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unset`        | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`         | Yes      | Current name of the user to update `{"type":"string"}`                                                                                                                                                                                                       |
| `new_name`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `password`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `group`        | No       | Exact User Manager group name. `{"type":"string","minLength":1}`                                                                                                                                                                                             |
| `shared_users` | No       | Use unlimited or 1 to 2147483647 simultaneous sessions. `{"anyOf":[{"type":"integer","minimum":1,"maximum":2147483647},{"type":"string","pattern":"^[1-9]\\d{0,9}$"},{"type":"string","const":"unlimited"}]}`                                                |
| `attributes`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `caller_id`    | No       | Caller ID the user is restricted to (e.g. MAC) `{"type":"string"}`                                                                                                                                                                                           |
| `otp_secret`   | No       | Base32 OTP shared secret for two-factor auth `{"type":"string"}`                                                                                                                                                                                             |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_user_manager_user

**Remove User Manager RADIUS User** · Risk: **destructive**

Permanently deletes a User Manager RADIUS user (`/user-manager user remove [find name=...]`) — verifies the user exists via count-only check first, then removes them. Does NOT automatically remove the user's profile assignments; check list_user_manager_user_profiles first. To disable without deleting use update_user_manager_user with `disabled=true`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## add_user_manager_profile

**Add User Manager Service Profile** · Risk: **write**

Creates a new User Manager service/billing profile (`/user-manager profile add`) — a named plan template that defines validity period (e.g. '30d'), price, and session override limits (`starts_when`, `override_shared_users`) that can be assigned to users. Profiles are templates only; to link a profile to a specific user use assign_user_manager_profile. For rate/quota constraints attach a limitation (add_user_manager_limitation). Returns the created profile's detail.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                             |
| `name`                  | Yes      | Profile name `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                 |
| `name_for_users`        | No       | Display name shown to users. On copies this defaults to the new profile name. `{"type":"string"}`                                                                                                                                                                                                                                                                |
| `validity`              | No       | Use unlimited or a whole number of seconds from 1 to 4294967295, e.g. 1h30m or 30d. Defaults to unlimited. Copies inherit the source validity. `{"type":"string"}`                                                                                                                                                                                               |
| `price`                 | No       | Use 0 to 42949672.95 in displayed units, with at most two decimal places and no leading zeros. `{"anyOf":[{"type":"number","minimum":0,"maximum":42949672.95},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$"}]}`                                                                                                                            |
| `starts_when`           | No       | `{"type":"string","enum":["assigned","first-auth"]}`                                                                                                                                                                                                                                                                                                             |
| `override_shared_users` | No       | Use off to inherit the user limit, unlimited or 1 to 2147483647 simultaneous sessions. `{"anyOf":[{"anyOf":[{"type":"integer","minimum":1,"maximum":2147483647},{"type":"string","pattern":"^[1-9]\\d{0,9}$"},{"type":"string","const":"unlimited"}],"description":"Use unlimited or 1 to 2147483647 simultaneous sessions."},{"type":"string","const":"off"}]}` |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                              |

## list_user_manager_profiles

**List User Manager Service Profiles** · Risk: **read**

Returns all User Manager service/billing profile templates (`/user-manager profile print`) — the named plans defining validity, price, and session limits. Optionally filter by partial `name_filter`. Not the same as user-profile assignments; to see which profiles are linked to which users use list_user_manager_user_profiles. Returns profile list.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## remove_user_manager_profile

**Remove User Manager Service Profile** · Risk: **destructive**

Permanently deletes a User Manager service/billing profile (`/user-manager profile remove [find name=...]`) — verifies existence via count-only check first, then removes the plan template. Does NOT automatically remove existing user-profile assignments that reference this profile; check list_user_manager_user_profiles before removing to avoid orphaned assignments. For creating a profile use add_user_manager_profile.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## assign_user_manager_profile

**Assign Service Profile to User Manager User** · Risk: **write**

Creates a user-profile assignment in User Manager (`/user-manager user-profile add`) — links an existing service profile plan to a specific user so the user inherits the plan's limits (rate, transfer, validity). Both `user` and `profile` must already exist; to create a user use add_user_manager_user; to create a profile use add_user_manager_profile. To view existing assignments use list_user_manager_user_profiles.

| Parameter   | Required | Definition                                                                                                                                                          |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Stable assignment ID. An active copy can inherit the source state and end time. Omit for a fresh validity period. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `user`      | Yes      | Exact User Manager login name `{"type":"string","minLength":1}`                                                                                                     |
| `profile`   | Yes      | Exact profile name `{"type":"string","minLength":1}`                                                                                                                |

## unassign_user_manager_profile

**Unassign one User Manager profile** · Risk: **destructive**

Remove one exact user-profile assignment by stable ID after verifying user and profile. Preserve other assignments and the shared profile. Inspect list_user_manager_sessions with exact_user before and after cleanup.

| Parameter | Required | Definition                                        |
| --------- | -------- | ------------------------------------------------- |
| `id`      | Yes      | `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}` |
| `user`    | Yes      | `{"type":"string","minLength":1}`                 |
| `profile` | Yes      | `{"type":"string","minLength":1}`                 |

## list_user_manager_user_profiles

**List User Manager User-Profile Assignments** · Risk: **read**

Returns all User Manager user-to-profile assignment records (`/user-manager user-profile print`) — shows which service profile plan is linked to each user. Optionally filter by partial `user_filter`. Not the same as listing profile definitions; for the plan templates themselves use list_user_manager_profiles. To create an assignment use assign_user_manager_profile.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `user_filter` | No       | Partial user match `{"type":"string"}` |

## provision_user_manager_router_secret

**Provision a User Manager NAS with a Private Secret File** · Risk: **write**

Register a UDP RADIUS client in User Manager and generate a 64-character shared secret on the router. A local container can read the key from radius.secret in its existing private storage directory. Keep this directory accessible only to the intended service. The secret never appears in tool input or output. A retry verifies an already matching NAS and file. Existing mismatches and partial configurations are preserved.

| Parameter          | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`             | Yes      | Exact User Manager NAS name `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `address`          | Yes      | RADIUS client's source IP `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `secret_directory` | Yes      | Existing private directory on the device, e.g. usb1/proxy-private `{"type":"string","maxLength":220,"pattern":"^(?:[\\w-][\\w.-]*\\/)+[\\w-][\\w.-]*$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `comment`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## add_user_manager_router

**Add User Manager RADIUS Client (Router/NAS)** · Risk: **write**

Registers a new RADIUS client (router or NAS device) in User Manager (`/user-manager router add`) — the network device that forwards authentication requests to this built-in RADIUS server. Requires a friendly `name`, the client's IP `address`, and a `shared_secret`; optionally set the CoA port. Not related to IP routing; for routing table entries use add_route. Returns the created entry with secrets redacted.

| Parameter       | Required | Definition                                                                                                                                                           |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `name`          | Yes      | Friendly name for the RADIUS client `{"type":"string"}`                                                                                                              |
| `address`       | Yes      | IP address of the RADIUS client `{"type":"string"}`                                                                                                                  |
| `shared_secret` | Yes      | Shared secret for the RADIUS client `{"type":"string"}`                                                                                                              |
| `coa_port`      | No       | Change-of-Authorization port `{"type":"integer","minimum":1,"maximum":65535}`                                                                                        |
| `protocol`      | No       | RADIUS transport protocol for this client `{"type":"string","enum":["udp","radsec"]}`                                                                                |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_user_manager_routers

**List User Manager RADIUS Clients (Routers/NAS)** · Risk: **read**

Returns all RADIUS clients (routers/NAS devices) registered in User Manager (`/user-manager router print`) — the devices authorized to forward authentication requests to this built-in RADIUS server. Filter by partial `name_filter`, exact name or exact source address. Not related to IP routing; for routing table entries use list_routes. Returns entries with secrets redacted.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name_filter` | No       | Partial name match `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `name`        | No       | Exact NAS name `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `address`     | No       | Exact NAS source IP address `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |

## monitor_user_manager_router

**Monitor User Manager NAS Request Counters** · Risk: **read**

Read Access-Request, authentication failure, accounting, CoA and disconnect counters for an exact User Manager NAS (router) name using /user-manager router monitor. Read once by default, or supply duration for up to 5s of text samples. Use proplist to select columns and as_value for one JSON object.

| Parameter               | Required | Definition                                                                                                                                                                                                                           |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Single snapshot by default. For repeated sampling omit once or use false and supply duration. `{"type":"boolean"}`                                                                                                                   |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `proplist`              | No       | Distinct public columns from describe_routeros_fields. Use operation=monitor-traffic for traffic rates or monitor for status. `{"minItems":1,"maxItems":66,"type":"array","items":{"type":"string","pattern":"^[a-z0-9.-]{1,64}$"}}` |
| `as_value`              | No       | Return one JSON snapshot even with duration. Multiple interfaces return an array. Omit for a text sample series. Native units can differ across versions. `{"type":"boolean"}`                                                       |
| `name`                  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                    |

## remove_user_manager_router

**Remove User Manager RADIUS Client (Router/NAS)** · Risk: **destructive**

Permanently removes a RADIUS client (router/NAS) from User Manager (`/user-manager router remove [find name=...]`) — verifies existence via count-only check first, then deletes the entry. The device will no longer be able to forward authentication requests to this RADIUS server after removal. Not related to IP routing; for routing table management use remove_route.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## add_user_manager_limitation

**Add User Manager Limitation Template** · Risk: **write**

Creates a new User Manager limitation template (`/user-manager limitation add`) — a reusable named set of rate and quota constraints: upload rate (`rate_limit_rx`, e.g. '10M'), download rate (`rate_limit_tx`), total transfer cap (`transfer_limit`, e.g. '10G'), and uptime cap (`uptime_limit`, e.g. '1d'). Limitations are templates attached to profiles, not users directly; for service plan templates use add_user_manager_profile. Returns the created limitation's detail.

| Parameter                       | Required | Definition                                                                                                                                                                                                                                                                                   |
| ------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                         |
| `name`                          | Yes      | Limitation name `{"type":"string"}`                                                                                                                                                                                                                                                          |
| `rate_limit_rx`                 | No       | User upload in bits per second, e.g. 10M `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                           |
| `rate_limit_tx`                 | No       | User download in bits per second, e.g. 10M `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                         |
| `rate_limit_min_rx`             | No       | Guaranteed upload rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                             |
| `rate_limit_min_tx`             | No       | Guaranteed download rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                           |
| `rate_limit_burst_rx`           | No       | Upload burst rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                                  |
| `rate_limit_burst_tx`           | No       | Download burst rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                                |
| `rate_limit_burst_threshold_rx` | No       | Upload burst threshold `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                             |
| `rate_limit_burst_threshold_tx` | No       | Download burst threshold `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                           |
| `rate_limit_burst_time_rx`      | No       | Upload burst time in whole seconds `{"type":"string"}`                                                                                                                                                                                                                                       |
| `rate_limit_burst_time_tx`      | No       | Download burst time in whole seconds `{"type":"string"}`                                                                                                                                                                                                                                     |
| `rate_limit_priority`           | No       | Queue priority 1..8 or 0 for the default `{"type":"integer","minimum":0,"maximum":8}`                                                                                                                                                                                                        |
| `download_limit`                | No       | Download cap in bytes, e.g. 5G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                     |
| `upload_limit`                  | No       | Upload cap in bytes, e.g. 5G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                       |
| `transfer_limit`                | No       | Total transfer cap in bytes, e.g. 10G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                              |
| `uptime_limit`                  | No       | Uptime cap in whole seconds, e.g. 1d `{"type":"string"}`                                                                                                                                                                                                                                     |
| `reset_counters_interval`       | No       | Use disabled, hourly, daily, weekly, monthly or 0..4294967291 whole seconds. Zero disables resets. `{"anyOf":[{"type":"string","enum":["disabled","hourly","daily","weekly","monthly"]},{"type":"string","description":"Use 0s or a RouterOS duration in whole seconds (0..4294967291)."}]}` |
| `reset_counters_start_time`     | No       | Use YYYY-MM-DD or mmm/DD/YYYY, optionally followed by HH:MM or HH:MM:SS. `{"type":"string"}`                                                                                                                                                                                                 |
| `comment`                       | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                          |

## list_user_manager_limitations

**List User Manager Limitation Templates** · Risk: **read**

Returns all User Manager limitation templates (`/user-manager limitation print`) — the named rate/quota constraint definitions (rate-limit-rx/tx, transfer-limit, uptime-limit) that can be attached to service profiles. Optionally filter by partial `name_filter`. Limitations are distinct from profile plan templates; for those use list_user_manager_profiles.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## remove_user_manager_limitation

**Remove User Manager Limitation Template** · Risk: **destructive**

Permanently deletes a User Manager limitation template (`/user-manager limitation remove [find name=...]`) — verifies existence via count-only check first, then removes the constraint definition. Does NOT check whether the limitation is still referenced by any profiles; verify with list_user_manager_profiles before removing to avoid orphaned references. For listing limitations use list_user_manager_limitations.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## list_user_manager_sessions

**List User Manager Accounting Sessions** · Risk: **read**

Returns User Manager RADIUS accounting session records (`/user-manager session print`) — the log of authentication and accounting events for users connecting through registered RADIUS clients. Optionally filter by user_filter, exact_user, acct_session_id or one received status. Use show_ids for stable row IDs and ended_only for completed records. Restrict to active sessions with `active_only=true`. Returns session data including bytes transferred, uptime, and status. For the user accounts themselves use list_user_manager_users; for registered RADIUS clients use list_user_manager_routers.

| Parameter         | Required | Definition                                                                                                                                |
| ----------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `user_filter`     | No       | Partial user match `{"type":"string"}`                                                                                                    |
| `exact_user`      | No       | Exact account for before/after session checks, without regex matching `{"type":"string","minLength":1}`                                   |
| `acct_session_id` | No       | Exact acct-session-id as text, including leading zeros. `{"type":"string","minLength":1}`                                                 |
| `status_filter`   | No       | Require this accounting status among the received messages. `{"type":"string","enum":["start","stop","interim","close-acked","expired"]}` |
| `ended_only`      | No       | Only inactive sessions with an end time. `{"default":false,"type":"boolean"}`                                                             |
| `show_ids`        | No       | Show stable .id values instead of console row numbers. `{"default":false,"type":"boolean"}`                                               |
| `active_only`     | No       | Only show currently active sessions `{"default":false,"type":"boolean"}`                                                                  |

## copy_user_manager_session

**Copy a Closed User Manager Accounting Record** · Risk: **dangerous**

Duplicate one ended /user-manager session record with add copy-from. This also duplicates usage counters and can inflate accounting reports. Use only for an intentional historical duplicate. It does not reconnect a user. Inspect list_user_manager_sessions with show_ids first. A matching active or duplicate record blocks the copy.

| Parameter                      | Required | Definition                                                                                                                                                                        |
| ------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                    | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `expected_user`                | Yes      | Exact user on the source record. `{"type":"string","minLength":1}`                                                                                                                |
| `expected_acct_session_id`     | Yes      | Exact acct-session-id as text, including leading zeros. `{"type":"string","minLength":1}`                                                                                         |
| `confirm_duplicate_accounting` | Yes      | Confirm that duplicate usage may be counted in reports. `{"type":"boolean"}`                                                                                                      |
| `reason`                       | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## list_user_manager_profile_limitations

**List User Manager Profile Limitations** · Risk: **read**

List /user-manager profile-limitation links between service profiles and quota or rate limitations. Shows schedules and stable IDs. Filter by exact profile or limitation name.

| Parameter    | Required | Definition                        |
| ------------ | -------- | --------------------------------- |
| `profile`    | No       | `{"type":"string","minLength":1}` |
| `limitation` | No       | `{"type":"string","minLength":1}` |

## add_user_manager_profile_limitation

**Link a User Manager Limitation to a Profile** · Risk: **write**

Link an existing profile and limitation in /user-manager profile-limitation with an optional time window and weekdays. Omit them for the full schedule on new links or to inherit the source schedule on copies. Refuses an existing pair, including a scheduled one. Inspect list_user_manager_profile_limitations first. This can change subscribers' service.

| Parameter    | Required | Definition                                                                                                                                                                   |
| ------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`         |
| `from_time`  | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                          |
| `till_time`  | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                          |
| `weekdays`   | No       | `{"type":"string","pattern":"^(?:sunday\|monday\|tuesday\|wednesday\|thursday\|friday\|saturday)(?:,(?:sunday\|monday\|tuesday\|wednesday\|thursday\|friday\|saturday))*$"}` |
| `profile`    | Yes      | `{"type":"string","minLength":1}`                                                                                                                                            |
| `limitation` | Yes      | `{"type":"string","minLength":1}`                                                                                                                                            |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                          |

## save_user_manager_database

**Back up the User Manager database** · Risk: **dangerous**

Save the RADIUS User Manager database to a new .umb file on the router. This sensitive backup is separate from the system backup. Provide a base name without the .umb extension. To replace one existing backup, set overwrite and repeat the exact filename with its .umb extension in confirm_overwrite. Keep a separate copy before replacement.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,100}$"}`                                                                                                                            |
| `confirm`           | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `overwrite`         | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm_overwrite` | No       | `{"type":"string"}`                                                                                                                                                               |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## prepare_user_manager_output

**Prepare a User Manager report, voucher or batch of accounts** · Risk: **dangerous**

Generate a local report, a voucher for one verified user or up to 20 RADIUS accounts. Keep generated files private. Defaults to disabled accounts with generated passwords. Enabled accounts require explicit confirmation and random passwords. Results omit credentials and file contents.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"report"},"columns":{"minItems":1,"maxItems":14,"type":"array","items":{"type":"string","enum":["username","session-start","session-end","user-ip","calling-station-id","uptime","download","upload","acct-session-id","nas-ip-address","nas-port-type","nas-port-id","terminate-cause","nas-identifier"]}},"report_template":{"description":"Trusted filename under um5files/PRIVATE/TEMPLATES/reports.","type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\\.(?:[hH][tT][mM][lL]?\|[xX][mM][lL]\|[cC][sS][vV])$"}},"required":["action"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"voucher"},"id":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"},"user":{"type":"string","minLength":1,"maxLength":64},"private_storage":{"type":"boolean","const":true},"voucher_template":{"description":"Trusted filename under um5files/PRIVATE/TEMPLATES/vouchers, e.g. export.csv.","type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\\.(?:[hH][tT][mM][lL]?\|[xX][mM][lL]\|[cC][sS][vV])$"}},"required":["action","id","user","private_storage"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"batch"},"prefix":{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,15}$"},"count":{"type":"integer","minimum":1,"maximum":20},"username_length":{"description":"Random characters, excluding the prefix. Total at most 32.","type":"integer","minimum":3,"maximum":32},"username_characters":{"minItems":1,"maxItems":3,"type":"array","items":{"type":"string","enum":["uppercase","lowercase","numbers"]}},"password_length":{"description":"Defaults to 16. Nonrandom passwords are restricted to disabled accounts. Replace them before activation.","anyOf":[{"type":"integer","minimum":3,"maximum":32},{"type":"string","enum":["empty","same-as-username"]}]},"password_characters":{"minItems":1,"maxItems":3,"type":"array","items":{"type":"string","enum":["uppercase","lowercase","numbers"]}},"profile":{"description":"Exact User Manager profile name.","type":"string","minLength":1},"group":{"description":"Exact User Manager group name.","type":"string","minLength":1},"caller_id":{"description":"Calling-Station-Id restriction or bind for first login.","type":"string","minLength":1},"shared_users":{"anyOf":[{"type":"integer","minimum":1,"maximum":2147483647},{"type":"string","pattern":"^[1-9]\\d{0,9}$"},{"type":"string","const":"unlimited"}],"description":"Use unlimited or 1 to 2147483647 simultaneous sessions."},"comment":{"type":"string"},"disabled":{"description":"Defaults to true. To activate immediately append enabled to confirm_target.","type":"boolean"}},"required":["action","prefix","count"],"additionalProperties":false}]}` |
| `confirm_target` | Yes      | Repeat report, voucher ID username, or batch prefix count, separated by spaces. Append enabled for an active batch. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## update_user_manager_profile

**Update user manager profile** · Risk: **dangerous**

Edit one User Manager profile without deleting the row or replacing credentials (/user-manager profile set). Confirm the target. Refresh before retrying an unverified write.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                |
| `name_for_users`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                |
| `validity`              | No       | Use unlimited or a whole number of seconds from 1 to 4294967295, e.g. 1h30m or 30d. `{"type":"string"}`                                                                                                                                                                                                                                                          |
| `starts_when`           | No       | `{"type":"string","enum":["first-auth","assigned"]}`                                                                                                                                                                                                                                                                                                             |
| `override_shared_users` | No       | Use off to inherit the user limit, unlimited or 1 to 2147483647 simultaneous sessions. `{"anyOf":[{"anyOf":[{"type":"integer","minimum":1,"maximum":2147483647},{"type":"string","pattern":"^[1-9]\\d{0,9}$"},{"type":"string","const":"unlimited"}],"description":"Use unlimited or 1 to 2147483647 simultaneous sessions."},{"type":"string","const":"off"}]}` |
| `price`                 | No       | Use 0 to 42949672.95 in displayed units, with at most two decimal places and no leading zeros. `{"anyOf":[{"type":"number","minimum":0,"maximum":42949672.95},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$"}]}`                                                                                                                            |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                              |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}`                                                                                                     |
| `id`                    | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                |
| `confirm`               | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                                                                                                                              |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                |

## update_user_manager_limitation

**Update user manager limitation** · Risk: **dangerous**

Edit one User Manager limitation without deleting the row or replacing credentials (/user-manager limitation set). Confirm the target. Refresh before retrying an unverified write.

| Parameter                       | Required | Definition                                                                                                                                                                                                                                                                                   |
| ------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                            |
| `rate_limit_rx`                 | No       | User upload in bits per second, e.g. 10M `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                           |
| `rate_limit_tx`                 | No       | User download in bits per second, e.g. 10M `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                         |
| `rate_limit_min_rx`             | No       | Guaranteed upload rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                             |
| `rate_limit_min_tx`             | No       | Guaranteed download rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                           |
| `rate_limit_burst_rx`           | No       | Upload burst rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                                  |
| `rate_limit_burst_tx`           | No       | Download burst rate `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                                |
| `rate_limit_burst_threshold_rx` | No       | Upload burst threshold `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                             |
| `rate_limit_burst_threshold_tx` | No       | Download burst threshold `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                           |
| `rate_limit_burst_time_rx`      | No       | Upload burst time in whole seconds `{"type":"string"}`                                                                                                                                                                                                                                       |
| `rate_limit_burst_time_tx`      | No       | Download burst time in whole seconds `{"type":"string"}`                                                                                                                                                                                                                                     |
| `rate_limit_priority`           | No       | Queue priority 1..8 or 0 for the default `{"type":"integer","minimum":0,"maximum":8}`                                                                                                                                                                                                        |
| `download_limit`                | No       | Download cap in bytes, e.g. 5G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                     |
| `upload_limit`                  | No       | Upload cap in bytes, e.g. 5G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                                       |
| `transfer_limit`                | No       | Total transfer cap in bytes, e.g. 10G `{"anyOf":[{"type":"string"},{"type":"integer","minimum":0,"maximum":9007199254740991}]}`                                                                                                                                                              |
| `uptime_limit`                  | No       | Uptime cap in whole seconds, e.g. 1d `{"type":"string"}`                                                                                                                                                                                                                                     |
| `reset_counters_interval`       | No       | Use disabled, hourly, daily, weekly, monthly or 0..4294967291 whole seconds. Zero disables resets. `{"anyOf":[{"type":"string","enum":["disabled","hourly","daily","weekly","monthly"]},{"type":"string","description":"Use 0s or a RouterOS duration in whole seconds (0..4294967291)."}]}` |
| `reset_counters_start_time`     | No       | Use YYYY-MM-DD or mmm/DD/YYYY, optionally followed by HH:MM or HH:MM:SS. `{"type":"string"}`                                                                                                                                                                                                 |
| `comment`                       | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                          |
| `unset`                         | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}`                                 |
| `id`                            | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                            |
| `confirm`                       | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                                                          |
| `reason`                        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                            |

## update_user_manager_router

**Update user manager router** · Risk: **dangerous**

Edit one User Manager router without deleting the row or replacing credentials (/user-manager router set). Confirm the target. Refresh before retrying an unverified write.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                   |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `address`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `coa_port` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                             |
| `protocol` | No       | `{"type":"string","enum":["udp","radsec"]}`                                                                                                                                                                                                                  |
| `disabled` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `unset`    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `id`       | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `confirm`  | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                          |
| `reason`   | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                            |
