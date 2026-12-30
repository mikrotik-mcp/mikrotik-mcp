---
title: "PPP"
description: "Shared PPP backend: profiles, secrets, active sessions (`/ppp`)."
---

## Tools

- [Create PPP Profile](#create_ppp_profile)
- [List PPP Profiles](#list_ppp_profiles)
- [Get PPP Profile Details](#get_ppp_profile)
- [Update PPP Profile](#update_ppp_profile)
- [Remove PPP Profile](#remove_ppp_profile)
- [Create PPP Secret (VPN User Account)](#create_ppp_secret)
- [List PPP Secrets (VPN User Accounts)](#list_ppp_secrets)
- [Get PPP Secret Details](#get_ppp_secret)
- [Update PPP Secret (VPN User Account)](#update_ppp_secret)
- [Remove PPP Secret (VPN User Account)](#remove_ppp_secret)
- [List Active PPP Sessions](#get_ppp_active)
- [Get PPP AAA Settings](#get_ppp_aaa)
- [Update PPP AAA Settings](#update_ppp_aaa)
- [Disconnect Active PPP Session](#disconnect_ppp_active)

## create_ppp_profile

**Create PPP Profile** · Risk: **write**

Creates a reusable PPP profile (`/ppp profile add`) — a named template that defines local/remote address assignment, DNS push, TCP-MSS clamping, encryption policy, rate-limit, bridge, and single-session enforcement shared across L2TP, PPTP, SSTP, OpenVPN, and PPPoE sessions. Use this to standardise connection parameters without repeating them per-user; the profile name is then referenced in create_ppp_secret (`profile` field) and in tunnel client tools (create_l2tp_client, create_pptp_client, create_sstp_client, create_ovpn_client). For managing VPN user credentials themselves use create_ppp_secret. Returns the created profile's full detail including all fields. Rate-limit format example: '10M/10M'.

| Parameter                  | Required | Definition                                                                                                                                                |
| -------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                | No       | Stable source .id. Use a new name. The copy omits on-up and on-down scripts unless explicitly supplied. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `use_upnp`                 | No       | `{"type":"string","enum":["default","no","yes"]}`                                                                                                         |
| `interface_list`           | No       | `{"type":"string","minLength":1}`                                                                                                                         |
| `bridge_port_vid`          | No       | `{"type":"integer","minimum":1,"maximum":4094}`                                                                                                           |
| `bridge_port_trusted`      | No       | `{"type":"boolean"}`                                                                                                                                      |
| `remote_ipv6_prefix_pool`  | No       | `{"type":"string","minLength":1}`                                                                                                                         |
| `remote_ipv6_prefix_reuse` | No       | `{"type":"boolean"}`                                                                                                                                      |
| `use_ipv6`                 | No       | `{"type":"string","enum":["default","no","yes","required"]}`                                                                                              |
| `parent_queue`             | No       | `{"type":"string","minLength":1}`                                                                                                                         |
| `queue_type`               | No       | Upload and download queue types, e.g. default/default on RouterOS 7.26. `{"type":"string","minLength":1}`                                                 |
| `dhcpv6_lease_time`        | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                       |
| `dhcpv6_use_radius`        | No       | `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}`                                                                                    |
| `insert_queue_before`      | No       | `{"type":"string","minLength":1}`                                                                                                                         |
| `bridge_learning`          | No       | `{"type":"string","enum":["default","no","yes"]}`                                                                                                         |
| `name`                     | Yes      | Name for the new PPP profile `{"type":"string"}`                                                                                                          |
| `local_address`            | No       | Server-side tunnel IP or pool name `{"type":"string"}`                                                                                                    |
| `remote_address`           | No       | Client IP or address pool name `{"type":"string"}`                                                                                                        |
| `dns_server`               | No       | `{"type":"string"}`                                                                                                                                       |
| `wins_server`              | No       | WINS server IP(s) pushed to clients `{"type":"string"}`                                                                                                   |
| `address_list`             | No       | Address list to add the remote address to `{"type":"string"}`                                                                                             |
| `incoming_filter`          | No       | Firewall chain for incoming packets `{"type":"string"}`                                                                                                   |
| `outgoing_filter`          | No       | Firewall chain for outgoing packets `{"type":"string"}`                                                                                                   |
| `rate_limit`               | No       | Rate limit, e.g. '10M/10M' `{"type":"string"}`                                                                                                            |
| `session_timeout`          | No       | Max session duration, e.g. '1h' `{"type":"string"}`                                                                                                       |
| `idle_timeout`             | No       | Disconnect after this idle time, e.g. '5m' `{"type":"string"}`                                                                                            |
| `use_encryption`           | No       | `{"type":"string","enum":["default","yes","no","required"]}`                                                                                              |
| `use_mpls`                 | No       | MPLS over the link policy `{"type":"string","enum":["default","yes","no","required"]}`                                                                    |
| `use_compression`          | No       | Compression policy `{"type":"string","enum":["default","yes","no"]}`                                                                                      |
| `change_tcp_mss`           | No       | `{"type":"string","enum":["default","yes","no"]}`                                                                                                         |
| `only_one`                 | No       | Allow only one session per user `{"type":"string","enum":["default","yes","no"]}`                                                                         |
| `bridge`                   | No       | `{"type":"string"}`                                                                                                                                       |
| `bridge_horizon`           | No       | Bridge split-horizon group `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                          |
| `bridge_path_cost`         | No       | Bridge port path cost `{"type":"integer","minimum":1,"maximum":200000000}`                                                                                |
| `bridge_port_priority`     | No       | Bridge port priority `{"type":"integer","minimum":0,"maximum":255}`                                                                                       |
| `dhcpv6_pd_pool`           | No       | IPv6 prefix delegation pool name `{"type":"string"}`                                                                                                      |
| `on_up`                    | No       | Script to run when the session connects `{"type":"string"}`                                                                                               |
| `on_down`                  | No       | Script to run when the session disconnects `{"type":"string"}`                                                                                            |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                       |

## list_ppp_profiles

**List PPP Profiles** · Risk: **read**

Lists all PPP profiles (`/ppp profile print`) — reusable connection templates shared by L2TP, PPTP, SSTP, OpenVPN, and PPPoE sessions. Use this to discover available profile names before referencing them in create_ppp_secret or tunnel client tools. For full detail on a single profile use get_ppp_profile. For VPN user accounts use list_ppp_secrets. Supports optional partial-name filter. Returns a table of profiles with their address, DNS, rate-limit, and encryption settings.

| Parameter     | Required | Definition                                                         |
| ------------- | -------- | ------------------------------------------------------------------ |
| `name_filter` | No       | Literal name substring, including punctuation. `{"type":"string"}` |

## get_ppp_profile

**Get PPP Profile Details** · Risk: **read**

Fetches full detail for a single named PPP profile (`/ppp profile print detail where name=...`). Use list_ppp_profiles to enumerate available profile names first. For VPN user accounts (secrets) use get_ppp_secret instead. Returns all profile fields: local/remote address, DNS, rate-limit, encryption, TCP-MSS, bridge, only-one, and comment.

| Parameter      | Required | Definition                                                                                                                      |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | Yes      | `{"type":"string"}`                                                                                                             |
| `on_down_only` | No       | Return exact on-down script text for editing, including literal escapes and newlines. May contain secrets. `{"type":"boolean"}` |

## update_ppp_profile

**Update PPP Profile** · Risk: **write-idempotent**

Modifies an existing PPP profile's settings (`/ppp profile set [find name=...]`). Targets the profile by its current name; supply `new_name` to rename it. Any combination of fields can be updated — local/remote address, DNS, rate-limit (e.g. '10M/10M'), encryption, TCP-MSS, bridge, only-one. For updating VPN user credentials use update_ppp_secret instead. Use an empty string to clear on_up or on_down. Script changes verify the row by ID without returning script text. Other changes return updated details.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                   |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `use_upnp`                 | No       | `{"type":"string","enum":["default","no","yes"]}`                                                                                                                                                                                                            |
| `interface_list`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `bridge_port_vid`          | No       | `{"type":"integer","minimum":1,"maximum":4094}`                                                                                                                                                                                                              |
| `bridge_port_trusted`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `remote_ipv6_prefix_pool`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `remote_ipv6_prefix_reuse` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `use_ipv6`                 | No       | `{"type":"string","enum":["default","no","yes","required"]}`                                                                                                                                                                                                 |
| `parent_queue`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `queue_type`               | No       | Upload and download queue types, e.g. default/default on RouterOS 7.26. `{"type":"string","minLength":1}`                                                                                                                                                    |
| `dhcpv6_lease_time`        | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                          |
| `dhcpv6_use_radius`        | No       | `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}`                                                                                                                                                                                       |
| `insert_queue_before`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `bridge_learning`          | No       | `{"type":"string","enum":["default","no","yes"]}`                                                                                                                                                                                                            |
| `unset`                    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                     | Yes      | Current name of the PPP profile to update `{"type":"string"}`                                                                                                                                                                                                |
| `new_name`                 | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `local_address`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `remote_address`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dns_server`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `wins_server`              | No       | WINS server IP(s) pushed to clients `{"type":"string"}`                                                                                                                                                                                                      |
| `address_list`             | No       | Address list to add the remote address to `{"type":"string"}`                                                                                                                                                                                                |
| `incoming_filter`          | No       | Firewall chain for incoming packets `{"type":"string"}`                                                                                                                                                                                                      |
| `outgoing_filter`          | No       | Firewall chain for outgoing packets `{"type":"string"}`                                                                                                                                                                                                      |
| `rate_limit`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `session_timeout`          | No       | Max session duration, e.g. '1h' `{"type":"string"}`                                                                                                                                                                                                          |
| `idle_timeout`             | No       | Disconnect after this idle time, e.g. '5m' `{"type":"string"}`                                                                                                                                                                                               |
| `use_encryption`           | No       | `{"type":"string","enum":["default","yes","no","required"]}`                                                                                                                                                                                                 |
| `use_mpls`                 | No       | MPLS over the link policy `{"type":"string","enum":["default","yes","no","required"]}`                                                                                                                                                                       |
| `use_compression`          | No       | Compression policy `{"type":"string","enum":["default","yes","no"]}`                                                                                                                                                                                         |
| `change_tcp_mss`           | No       | `{"type":"string","enum":["default","yes","no"]}`                                                                                                                                                                                                            |
| `only_one`                 | No       | `{"type":"string","enum":["default","yes","no"]}`                                                                                                                                                                                                            |
| `bridge`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `bridge_horizon`           | No       | Bridge split-horizon group `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                             |
| `bridge_path_cost`         | No       | Bridge port path cost `{"type":"integer","minimum":1,"maximum":200000000}`                                                                                                                                                                                   |
| `bridge_port_priority`     | No       | Bridge port priority `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                          |
| `dhcpv6_pd_pool`           | No       | IPv6 prefix delegation pool name `{"type":"string"}`                                                                                                                                                                                                         |
| `on_up`                    | No       | Script to run when the session connects `{"type":"string"}`                                                                                                                                                                                                  |
| `on_down`                  | No       | Script to run when the session disconnects `{"type":"string"}`                                                                                                                                                                                               |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |

## remove_ppp_profile

**Remove PPP Profile** · Risk: **destructive**

Deletes a named PPP profile (`/ppp profile remove [find name=...]`) — the connection template shared by L2TP/PPTP/SSTP/OpenVPN/PPPoE sessions. Performs a count-only existence check first; returns not-found if the profile does not exist. Does NOT delete VPN user accounts — for that use remove_ppp_secret. Any secret or tunnel client that references this profile will fall back to the router default profile after removal.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_ppp_secret

**Create PPP Secret (VPN User Account)** · Risk: **write**

Creates a PPP secret — a VPN user credential (`/ppp secret add`) — used by the router's L2TP, PPTP, SSTP, OpenVPN, and PPPoE servers to authenticate incoming clients. A secret stores username, password, the service it applies to (any/async/l2tp/pptp/sstp/ovpn/pppoe), an optional profile reference (create_ppp_profile), and per-user address overrides. This creates the server-side user account; for creating the tunnel client interface itself use create_l2tp_client, create_pptp_client, create_sstp_client, or create_ovpn_client. For connection template settings shared across users use create_ppp_profile. Returns the created secret's detail (password redacted in output).

| Parameter            | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`          | No       | Stable source .id. Supply a new username and password and set disabled=true. Omit service to inherit the source service. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                   |
| `ipv6_routes`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `remote_ipv6_prefix` | No       | `{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}` |
| `name`               | Yes      | Username for the secret `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `password`           | Yes      | Password for the secret `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `service`            | No       | Service for the account. Defaults to any on normal creation and inherits on copy. `{"type":"string","enum":["any","async","l2tp","pptp","sstp","ovpn","pppoe"]}`                                                                                                                                                                                                                                                                                                                             |
| `profile`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `local_address`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `remote_address`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `routes`             | No       | Routes added while this client is connected `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `caller_id`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `limit_bytes_in`     | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}`                                                                                                                                                                                                                                                        |
| `limit_bytes_out`    | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}`                                                                                                                                                                                                                                                        |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `disabled`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## list_ppp_secrets

**List PPP Secrets (VPN User Accounts)** · Risk: **read**

Lists PPP secrets — VPN user credentials (`/ppp secret print`) — configured on the router's L2TP/PPTP/SSTP/OpenVPN/PPPoE servers. Passwords are redacted in all output. Supports optional partial-name filter and exact service filter (any/async/l2tp/pptp/sstp/ovpn/pppoe). For full detail on a single user account use get_ppp_secret. For connection templates use list_ppp_profiles. Returns a table of secrets with username, service, profile, and address assignments.

| Parameter        | Required | Definition                                                                                         |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `name_filter`    | No       | Literal name substring, including punctuation. `{"type":"string"}`                                 |
| `service_filter` | No       | Exact service match `{"type":"string","enum":["any","async","l2tp","pptp","sstp","ovpn","pppoe"]}` |

## get_ppp_secret

**Get PPP Secret Details** · Risk: **read**

Fetches full detail for a single named PPP secret — a VPN user credential (`/ppp secret print detail where name=...`). Password is redacted in the returned output. Use list_ppp_secrets to enumerate available usernames first. For PPP connection templates use get_ppp_profile instead. Returns all secret fields: service, profile, local/remote address, caller-id, disabled state, and comment.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_ppp_secret

**Update PPP Secret (VPN User Account)** · Risk: **write-idempotent**

Modifies an existing PPP secret — a VPN user credential (`/ppp secret set`). Targets the account by its current username; supply `new_name` to rename it. Any combination of fields can be changed — password, service restriction (any/async/l2tp/pptp/sstp/ovpn/pppoe), profile, local/remote address, caller-id, comment, or disabled state. For updating connection templates (rate-limit, encryption, DNS) use update_ppp_profile instead. Verifies the stable account ID, name and both session byte limits without displaying credentials. Set a limit to zero to remove it.

| Parameter            | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ipv6_routes`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `remote_ipv6_prefix` | No       | `{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}` |
| `unset`              | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}`                                                                                                                                                                                                                                 |
| `name`               | Yes      | Current username of the secret to update `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `new_name`           | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                                                                                                                                                                                                                                                         |
| `password`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `service`            | No       | `{"type":"string","enum":["any","async","l2tp","pptp","sstp","ovpn","pppoe"]}`                                                                                                                                                                                                                                                                                                                                                                                                               |
| `profile`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `local_address`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `remote_address`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `routes`             | No       | Routes added while this client is connected `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `caller_id`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `limit_bytes_in`     | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}`                                                                                                                                                                                                                                                        |
| `limit_bytes_out`    | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}`                                                                                                                                                                                                                                                        |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## remove_ppp_secret

**Remove PPP Secret (VPN User Account)** · Risk: **destructive**

Deletes a named PPP secret — a VPN user credential (`/ppp secret remove [find name=...]`). Performs a count-only existence check first; returns not-found if the username does not exist. This removes only the user account — it does NOT disconnect any currently active session for that user; use disconnect_ppp_active for that. For removing the connection template use remove_ppp_profile instead.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## get_ppp_active

**List Active PPP Sessions** · Risk: **read**

Lists currently connected PPP sessions (`/ppp active print`) — L2TP, PPTP, SSTP, OpenVPN, and PPPoE clients that are live on the router right now. Use this to monitor active VPN connections; supports optional partial-username filter (`name_filter`), exact service filter (`service_filter`), and `detail` output (includes session-id, caller-id, limit-bytes, uptime). Active sessions are read-only runtime state — to force-disconnect one use disconnect_ppp_active; to manage the underlying user account use list_ppp_secrets. For IDs, exact filters or one field, use read_routeros_table with /ppp/active. Its id is the RouterOS row ID, distinct from session-id.

| Parameter        | Required | Definition                                                                                                                              |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `name_filter`    | No       | Literal username substring, including punctuation. `{"type":"string"}`                                                                  |
| `service_filter` | No       | Filter by PPP service type, e.g. 'ovpn', 'l2tp', 'pppoe' `{"type":"string","enum":["any","async","l2tp","pptp","sstp","ovpn","pppoe"]}` |
| `detail`         | No       | Include full detail fields (session-id, caller-id, encoding, etc.) `{"default":false,"type":"boolean"}`                                 |

## get_ppp_aaa

**Get PPP AAA Settings** · Risk: **read**

Read global PPP AAA / RADIUS settings (`/ppp aaa print`) — whether PPP services (OpenVPN, L2TP, PPTP, SSTP, PPPoE) authenticate via RADIUS (`use-radius`), send accounting updates (`accounting`), interim update interval, and circuit-id-in-nas-port-id. Use to verify User Manager / RADIUS integration for PPP clients.

No tool-specific parameters.

## update_ppp_aaa

**Update PPP AAA Settings** · Risk: **write-idempotent**

Update global PPP AAA / RADIUS settings (`/ppp aaa set`) — toggle RADIUS authentication (`use_radius`), accounting (`accounting`), `interim_update` interval, and `use_circuit_id_in_nas_port_id`. Read current state first with get_ppp_aaa.

| Parameter                       | Required | Definition                                                                          |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------- |
| `enable_ipv6_accounting`        | No       | `{"type":"boolean"}`                                                                |
| `use_radius`                    | No       | Authenticate PPP users against RADIUS / User Manager `{"type":"boolean"}`           |
| `accounting`                    | No       | Send RADIUS accounting start/stop/interim packets `{"type":"boolean"}`              |
| `interim_update`                | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}` |
| `use_circuit_id_in_nas_port_id` | No       | Include DHCP/PPPoE circuit-id in RADIUS NAS-Port-Id attribute `{"type":"boolean"}`  |

## disconnect_ppp_active

**Disconnect Active PPP Session** · Risk: **destructive**

Force-disconnects a currently active PPP session by unique username or stable ID (`/ppp active remove`). Use get_ppp_active to find the exact username of a live session before calling this. This terminates the live connection only — it does NOT delete the underlying user account; use remove_ppp_secret for that. The client may immediately reconnect if its credentials remain valid in /ppp secret.

| Parameter | Required | Definition                                                                               |
| --------- | -------- | ---------------------------------------------------------------------------------------- |
| `name`    | No       | Unique active session username, exclusive with numbers `{"type":"string","minLength":1}` |
| `numbers` | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`        |
