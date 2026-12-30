---
title: "IGMP Proxy"
description: "IGMP proxy settings, interfaces and forwarding cache (`/routing igmp-proxy`)."
---

## Tools

- [Get IGMP Proxy Global Settings](#get_igmp_proxy_settings)
- [Update IGMP Proxy Global Settings](#update_igmp_proxy_settings)
- [List IGMP Proxy Interfaces](#list_igmp_proxy_interfaces)
- [Add IGMP Proxy Interface](#add_igmp_proxy_interface)
- [Update IGMP Proxy Interface](#update_igmp_proxy_interface)
- [Remove IGMP Proxy Interface](#remove_igmp_proxy_interface)
- [Enable or Disable IGMP Proxy Interface](#set_igmp_proxy_interface_enabled)
- [List IGMP Proxy Multicast Forwarding Cache](#list_igmp_proxy_mfc)
- [Add igmp proxy mfc](#add_igmp_proxy_mfc)
- [Update igmp proxy mfc](#update_igmp_proxy_mfc)
- [Remove igmp proxy mfc](#remove_igmp_proxy_mfc)

## get_igmp_proxy_settings

**Get IGMP Proxy Global Settings** · Risk: **read**

Read global IGMP proxy settings (`/routing igmp-proxy print`). IGMP proxy forwards IPv4 multicast between a single upstream interface and one or more downstream interfaces without a full multicast routing daemon — ideal for IPTV distribution. For interface membership configuration use `list_igmp_proxy_interfaces`; for live forwarding state use `list_igmp_proxy_mfc`. Returns the global query timers and robustness. Versions before 7.25 may also report quick-leave.

No tool-specific parameters.

## update_igmp_proxy_settings

**Update IGMP Proxy Global Settings** · Risk: **write-idempotent**

Update global IGMP proxy settings (`/routing igmp-proxy set`). Tunes IPv4 multicast membership refresh timing and fast-leave behaviour for the proxy daemon. For interface-level changes use `update_igmp_proxy_interface`. On older versions, `quick_leave` prunes a multicast group immediately on member leave — recommended for IPTV channel zapping; `query_interval` e.g. "125s"; `query_response_interval` e.g. "10s". Returns updated settings on success.

| Parameter                    | Required | Definition                                                                      |
| ---------------------------- | -------- | ------------------------------------------------------------------------------- |
| `last_member_query_interval` | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}` |
| `query_interval`             | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}` |
| `query_response_interval`    | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}` |
| `robustness`                 | No       | IGMP robustness from 1 to 7. `{"type":"integer","minimum":1,"maximum":7}`       |
| `quick_leave`                | No       | Legacy routers only, unavailable on 7.25 and later `{"type":"boolean"}`         |

## list_igmp_proxy_interfaces

**List IGMP Proxy Interfaces** · Risk: **read**

List all IGMP proxy interface entries (`/routing igmp-proxy interface print detail`). Shows each interface's role (upstream vs downstream), alternative subnets, TTL threshold, and enabled state. Exactly one interface must be `upstream` (toward the IPv4 multicast source); all others are downstream toward receivers. For live forwarding state use `list_igmp_proxy_mfc`; to add an entry use `add_igmp_proxy_interface`. Use view=configuration to see stored timer and robustness overrides omitted by print.

| Parameter | Required | Definition                                                                                                                       |
| --------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `view`    | No       | Interface details (default) or saved interface settings from export terse. `{"type":"string","enum":["configuration","detail"]}` |

## add_igmp_proxy_interface

**Add IGMP Proxy Interface** · Risk: **write**

Add an interface to the IGMP proxy configuration (`/routing igmp-proxy interface add`). Registers a network interface as either upstream (`upstream=true`, toward the IPv4 multicast source) or downstream (toward receivers). Only one upstream interface is permitted per proxy instance. `alternative_subnets` whitelists extra source subnets reachable through this interface (e.g. "10.0.0.0/8"); `threshold` sets the minimum TTL required to forward. For updating an existing entry use `update_igmp_proxy_interface`; to view current entries use `list_igmp_proxy_interfaces`.

| Parameter                    | Required | Definition                                                                                                                                                           |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `last_member_query_interval` | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                      |
| `query_interval`             | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                      |
| `query_response_interval`    | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                      |
| `robustness`                 | No       | IGMP robustness from 1 to 7. `{"type":"integer","minimum":1,"maximum":7}`                                                                                            |
| `alternative_subnets`        | No       | Comma-separated IPv4 networks, e.g. 10.0.0.0/8. Empty clears the list. `{"type":"string"}`                                                                           |
| `threshold`                  | No       | Minimum TTL to forward (0..255). `{"type":"integer","minimum":0,"maximum":255}`                                                                                      |
| `interface`                  | Yes      | Interface name `{"type":"string"}`                                                                                                                                   |
| `upstream`                   | No       | true = upstream (toward source), false = downstream `{"type":"boolean"}`                                                                                             |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                 |

## update_igmp_proxy_interface

**Update IGMP Proxy Interface** · Risk: **write-idempotent**

Update an existing IGMP proxy interface entry by name (`/routing igmp-proxy interface set [find interface=...]`). Modifies the upstream/downstream role, alternative subnets, TTL threshold, comment, or disabled state of the named interface. For adding a new interface use `add_igmp_proxy_interface`; to toggle only the enabled state use `set_igmp_proxy_interface_enabled`. Use new_interface to move a static entry and verify its stable ID.

| Parameter                    | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new_interface`              | No       | Move this static row to an unused interface. Check connectivity before moving an active entry. The current interface selects the row. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                               |
| `last_member_query_interval` | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                                                                                                              |
| `query_interval`             | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                                                                                                              |
| `query_response_interval`    | No       | Use 125s or a RouterOS duration in whole seconds (1..3600). `{"type":"string"}`                                                                                                                                                                              |
| `robustness`                 | No       | IGMP robustness from 1 to 7. `{"type":"integer","minimum":1,"maximum":7}`                                                                                                                                                                                    |
| `alternative_subnets`        | No       | Comma-separated IPv4 networks, e.g. 10.0.0.0/8. Empty clears the list. `{"type":"string"}`                                                                                                                                                                   |
| `threshold`                  | No       | Minimum TTL to forward (0..255). `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                              |
| `unset`                      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `interface`                  | Yes      | Existing IGMP-proxy interface name `{"type":"string"}`                                                                                                                                                                                                       |
| `upstream`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_igmp_proxy_interface

**Remove IGMP Proxy Interface** · Risk: **destructive**

Remove an IGMP proxy interface entry by name (`/routing igmp-proxy interface remove [find interface=...]`). Permanently deletes the interface from the proxy configuration; multicast groups that relied on it will stop being forwarded. For disabling without removal use `set_igmp_proxy_interface_enabled`. Provide the interface name as it appears in `list_igmp_proxy_interfaces`.

| Parameter   | Required | Definition                                              |
| ----------- | -------- | ------------------------------------------------------- |
| `interface` | Yes      | IGMP-proxy interface name to remove `{"type":"string"}` |

## set_igmp_proxy_interface_enabled

**Enable or Disable IGMP Proxy Interface** · Risk: **write-idempotent**

Enable or disable a single IGMP proxy interface by name (`/routing igmp-proxy interface set [find interface=...] disabled=yes/no`). Pauses multicast forwarding through the interface without removing its configuration. For full property changes use `update_igmp_proxy_interface`; to permanently remove the entry use `remove_igmp_proxy_interface`. Provide the interface name as it appears in `list_igmp_proxy_interfaces`.

| Parameter   | Required | Definition                                    |
| ----------- | -------- | --------------------------------------------- |
| `interface` | Yes      | IGMP-proxy interface name `{"type":"string"}` |
| `enabled`   | Yes      | `{"type":"boolean"}`                          |

## list_igmp_proxy_mfc

**List IGMP Proxy Multicast Forwarding Cache** · Risk: **read**

List the live multicast forwarding cache (MFC) entries (`/routing igmp-proxy mfc print detail`). Shows each active IPv4 (source, group) pair and the downstream interfaces each is currently being forwarded to — runtime state populated by IGMP join messages, not user-configured entries. Read-only; entries cannot be created or removed via this tool. For interface configuration see `list_igmp_proxy_interfaces`; for global settings see `get_igmp_proxy_settings`.

No tool-specific parameters.

## add_igmp_proxy_mfc

**Add igmp proxy mfc** · Risk: **dangerous**

Add one static multicast forwarding rule. Dynamic rows are excluded (/routing igmp-proxy mfc add). Confirm the target. Refresh before retrying an unverified write.

| Parameter               | Required | Definition                                                                                                                                                                        |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `group`                 | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `source`                | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `upstream_interface`    | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `downstream_interfaces` | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm`               | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## update_igmp_proxy_mfc

**Update igmp proxy mfc** · Risk: **dangerous**

Update one static multicast forwarding rule. Dynamic rows are excluded (/routing igmp-proxy mfc set). Confirm the target. Refresh before retrying an unverified write.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `group`                 | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `source`                | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `upstream_interface`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `downstream_interfaces` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `id`                    | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `confirm`               | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                          |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                            |

## remove_igmp_proxy_mfc

**Remove igmp proxy mfc** · Risk: **dangerous**

Remove one static multicast forwarding rule. Dynamic rows are excluded (/routing igmp-proxy mfc remove). Confirm the target. Refresh before retrying an unverified write.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm` | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
