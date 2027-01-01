---
title: "PPPoE"
description: "PPPoE client WAN uplinks and PPPoE server instances (`/interface pppoe-client`, `/interface pppoe-server`)."
---

## Tools

- [Create PPPoE Client Interface](#create_pppoe_client)
- [List PPPoE Client Interfaces](#list_pppoe_clients)
- [Monitor PPPoE Client Status](#monitor_pppoe_client)
- [Reconnect an Enabled PPPoE Client](#reconnect_pppoe_client)
- [Update PPPoE Client Interface](#update_pppoe_client)
- [Remove PPPoE Client Interface](#remove_pppoe_client)
- [Create PPPoE Server Instance](#create_pppoe_server)
- [List PPPoE Server Instances](#list_pppoe_servers)
- [Update PPPoE Server Instance](#update_pppoe_server)
- [Remove PPPoE Server Instance](#remove_pppoe_server)

## create_pppoe_client

**Create PPPoE Client Interface** · Risk: **write**

Creates a PPPoE client interface (`/interface pppoe-client add`) for ISP WAN uplinks (ADSL/VDSL/FTTH). Supports username/password, service-name, default route, peer DNS, MTU/MRU, dial-on-demand, keepalive-timeout, and profile.

| Parameter                | Required | Definition                                                                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy_from`              | No       | Stable source .id. Supply the destination interface, name, user and replacement password. Set disabled=true. Omitted route and DNS settings are inherited. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `allow`                  | No       | `{"type":"string","pattern":"^(pap\|chap\|mschap1\|mschap2)(,(pap\|chap\|mschap1\|mschap2))*$"}`                                                                                                             |
| `host_uniq`              | No       | `{"type":"string","pattern":"^(?:0[xX])?(?:[0-9a-fA-F]{2})+$"}`                                                                                                                                              |
| `name`                   | Yes      | PPPoE client interface name, e.g. 'pppoe-out1' `{"type":"string","pattern":"^\\S+$"}`                                                                                                                        |
| `interface`              | Yes      | Underlying Ethernet/VLAN interface facing the ISP `{"type":"string"}`                                                                                                                                        |
| `user`                   | Yes      | PPPoE account username `{"type":"string"}`                                                                                                                                                                   |
| `password`               | No       | PPPoE account password `{"type":"string"}`                                                                                                                                                                   |
| `service_name`           | No       | ISP PPPoE service name `{"type":"string"}`                                                                                                                                                                   |
| `ac_name`                | No       | Access Concentrator name `{"type":"string"}`                                                                                                                                                                 |
| `profile`                | No       | PPP profile name (default: 'default') `{"type":"string"}`                                                                                                                                                    |
| `add_default_route`      | No       | Install default route via PPPoE. Defaults to true except on copies. `{"type":"boolean"}`                                                                                                                     |
| `default_route_distance` | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                               |
| `use_peer_dns`           | No       | Accept DNS servers from ISP. Defaults to false except on copies. `{"type":"boolean"}`                                                                                                                        |
| `dial_on_demand`         | No       | `{"type":"boolean"}`                                                                                                                                                                                         |
| `max_mtu`                | No       | Max MTU, e.g. 1480 or 1492 `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                   |
| `max_mru`                | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                              |
| `mrru`                   | No       | Multilink reconstructed size from 1500 to 16384, or disabled. `{"anyOf":[{"type":"integer","minimum":1500,"maximum":16384},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`    |
| `keepalive_timeout`      | No       | Timeout in seconds, 0 to 2147483647, or disabled. `{"anyOf":[{"type":"integer","minimum":0,"maximum":2147483647},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`              |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                                          |
| `disabled`               | No       | Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3). `{"type":"boolean"}`                                                                                                    |

## list_pppoe_clients

**List PPPoE Client Interfaces** · Risk: **read**

Lists configured PPPoE client interfaces (`/interface pppoe-client print detail`). Optional `name_filter` and `interface_filter`.

| Parameter          | Required | Definition                                          |
| ------------------ | -------- | --------------------------------------------------- |
| `name_filter`      | No       | Partial name match `{"type":"string"}`              |
| `interface_filter` | No       | Exact underlying interface name `{"type":"string"}` |

## monitor_pppoe_client

**Monitor PPPoE Client Status** · Risk: **read**

Reads live PPPoE client session status (`/interface pppoe-client monitor ... once`) — status (connected/dialing/disconnected), uptime, AC name, AC MAC, local/remote IP, and MTU. Read once by default, or supply duration for up to 5s of text samples. Use proplist to select columns and as_value for one JSON object.

| Parameter               | Required | Definition                                                                                                                                                                                                                           |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Single snapshot by default. For repeated sampling omit once or use false and supply duration. `{"type":"boolean"}`                                                                                                                   |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `proplist`              | No       | Distinct public columns from describe_routeros_fields. Use operation=monitor-traffic for traffic rates or monitor for status. `{"minItems":1,"maxItems":66,"type":"array","items":{"type":"string","pattern":"^[a-z0-9.-]{1,64}$"}}` |
| `as_value`              | No       | Return one JSON snapshot even with duration. Multiple interfaces return an array. Omit for a text sample series. Native units can differ across versions. `{"type":"boolean"}`                                                       |
| `name`                  | Yes      | PPPoE client interface name `{"type":"string"}`                                                                                                                                                                                      |

## reconnect_pppoe_client

**Reconnect an Enabled PPPoE Client** · Risk: **dangerous**

Interrupt one enabled PPPoE client for 500 ms in a router-local job, then check administrative and running state. May disconnect management. Requires alternate access and exact name confirmation. Unsupported during Safe Mode.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `confirm_target` | Yes      | Repeat the exact name to confirm interruption and alternate access. `{"type":"string","minLength":1}`                                                                             |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## update_pppoe_client

**Update PPPoE Client Interface** · Risk: **write-idempotent**

Updates an existing PPPoE client (`/interface pppoe-client set [find name=...]`). Supports `unset` to clear optional fields.

| Parameter                | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `allow`                  | No       | `{"type":"string","pattern":"^(pap\|chap\|mschap1\|mschap2)(,(pap\|chap\|mschap1\|mschap2))*$"}`                                                                                                                                                             |
| `host_uniq`              | No       | `{"type":"string","pattern":"^(?:0[xX])?(?:[0-9a-fA-F]{2})+$"}`                                                                                                                                                                                              |
| `name`                   | Yes      | Current PPPoE client name `{"type":"string"}`                                                                                                                                                                                                                |
| `new_name`               | No       | Optional new name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                     |
| `interface`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `user`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `password`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `service_name`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `ac_name`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `profile`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `add_default_route`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `default_route_distance` | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                               |
| `use_peer_dns`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `dial_on_demand`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `max_mtu`                | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                                                                              |
| `max_mru`                | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                                                                              |
| `mrru`                   | No       | Multilink reconstructed size from 1500 to 16384, or disabled. `{"anyOf":[{"type":"integer","minimum":1500,"maximum":16384},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`                                                    |
| `keepalive_timeout`      | No       | Timeout in seconds, 0 to 2147483647, or disabled. `{"anyOf":[{"type":"integer","minimum":0,"maximum":2147483647},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`                                                              |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                  | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_pppoe_client

**Remove PPPoE Client Interface** · Risk: **destructive**

Permanently removes a PPPoE client interface (`/interface pppoe-client remove`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_pppoe_server

**Create PPPoE Server Instance** · Risk: **write**

Creates a PPPoE server listener on an interface (`/interface pppoe-server server add`) to accept PPPoE subscriber connections (ISP / access concentrator).

| Parameter               | Required | Definition                                                                                                                                                                                                |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Stable source .id. Supply an unused service-name and interface pair. Stage with disabled=true. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                          |
| `accept_empty_service`  | No       | `{"type":"boolean"}`                                                                                                                                                                                      |
| `accept_untagged`       | No       | `{"type":"boolean"}`                                                                                                                                                                                      |
| `pado_delay`            | No       | PADO delay in milliseconds. `{"type":"integer","minimum":0,"maximum":10000}`                                                                                                                              |
| `pppoe_over_vlan_range` | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `service_name`          | Yes      | PPPoE service name `{"type":"string"}`                                                                                                                                                                    |
| `interface`             | Yes      | Interface on which to listen for PPPoE discovery `{"type":"string"}`                                                                                                                                      |
| `default_profile`       | No       | PPP profile for incoming sessions `{"type":"string"}`                                                                                                                                                     |
| `max_mtu`               | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                           |
| `max_mru`               | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                           |
| `mrru`                  | No       | Multilink reconstructed size from 1500 to 16384, or disabled. `{"anyOf":[{"type":"integer","minimum":1500,"maximum":16384},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}` |
| `keepalive_timeout`     | No       | Timeout in seconds, 0 to 2147483647, or disabled. `{"anyOf":[{"type":"integer","minimum":0,"maximum":2147483647},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`           |
| `max_sessions`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","const":"unlimited"}]}`                                                                                                   |
| `one_session_per_host`  | No       | `{"type":"boolean"}`                                                                                                                                                                                      |
| `authentication`        | No       | Comma-separated methods: pap,chap,mschap1,mschap2 `{"type":"string"}`                                                                                                                                     |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `disabled`              | No       | Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3). `{"type":"boolean"}`                                                                                                 |

## list_pppoe_servers

**List PPPoE Server Instances** · Risk: **read**

Lists configured PPPoE server listeners (`/interface pppoe-server server print detail`) and active bindings when `include_bindings=true`.

| Parameter          | Required | Definition                                                                              |
| ------------------ | -------- | --------------------------------------------------------------------------------------- |
| `include_bindings` | No       | Also list `/interface pppoe-server print` bindings `{"default":false,"type":"boolean"}` |

## update_pppoe_server

**Update PPPoE Server Instance** · Risk: **write-idempotent**

Update one PPPoE server by unique service name. The current service name must match exactly one listener.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `accept_empty_service`  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `accept_untagged`       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `pado_delay`            | No       | PADO delay in milliseconds. `{"type":"integer","minimum":0,"maximum":10000}`                                                                                                                                                                                 |
| `pppoe_over_vlan_range` | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `service_name`          | Yes      | Current service-name `{"type":"string"}`                                                                                                                                                                                                                     |
| `new_service_name`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `interface`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `default_profile`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `max_mtu`               | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                                                                              |
| `max_mru`               | No       | `{"anyOf":[{"type":"integer","minimum":512,"maximum":16384},{"type":"string","const":"auto"}]}`                                                                                                                                                              |
| `mrru`                  | No       | Multilink reconstructed size from 1500 to 16384, or disabled. `{"anyOf":[{"type":"integer","minimum":1500,"maximum":16384},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`                                                    |
| `keepalive_timeout`     | No       | Timeout in seconds, 0 to 2147483647, or disabled. `{"anyOf":[{"type":"integer","minimum":0,"maximum":2147483647},{"type":"string","const":"disabled"},{"type":"string","pattern":"^[0-9]+$"}]}`                                                              |
| `max_sessions`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","const":"unlimited"}]}`                                                                                                                                                      |
| `one_session_per_host`  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `authentication`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_pppoe_server

**Remove PPPoE Server Instance** · Risk: **destructive**

Remove one PPPoE server listener by unique service name.

| Parameter      | Required | Definition          |
| -------------- | -------- | ------------------- |
| `service_name` | Yes      | `{"type":"string"}` |
