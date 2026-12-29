---
title: "802.1X — Server"
description: "802.1X authenticator: port-based access control via RADIUS (`/interface dot1x server`)."
---

## Tools

- [Add 802.1X Server (Authenticator) Entry](#add_dot1x_server)
- [List 802.1X Server (Authenticator) Entries](#list_dot1x_servers)
- [Get 802.1X Server (Authenticator) Entry Detail](#get_dot1x_server)
- [Update 802.1X Server (Authenticator) Entry](#update_dot1x_server)
- [Remove 802.1X Server (Authenticator) Entry](#remove_dot1x_server)

## add_dot1x_server

**Add 802.1X Server (Authenticator) Entry** · Risk: **write**

Creates an 802.1X authenticator entry on an interface (`/interface dot1x server add`), enabling port-based network access control (IEEE 802.1X) enforced against a RADIUS server. Use this to require EAP supplicant authentication (`dot1x`), MAC-bypass authentication (`mac-auth`), or both on a physical port before granting network access. For viewing existing entries use `list_dot1x_servers`; for modifying use `update_dot1x_server`; for removal use `remove_dot1x_server`. Returns a verified ID for disabled copies and full detail for standard creation.

Notes:
auth_types: 'dot1x' (EAP supplicant), 'mac-auth' (MAC bypass), or
'dot1x,mac-auth' or 'mac-auth,dot1x' (both).
guest_vlan_id / reject_vlan_id / server_fail_vlan_id: VLAN to assign
when there is no supplicant, on auth failure, or when RADIUS is
unreachable (number, or 'none').
interim_update: RADIUS interim-accounting update interval, e.g. '5m' or '0s'.

| Parameter             | Required | Definition                                                                                                                                                                                                              |
| --------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth_timeout`        | No       | 100ms through 42949672.95s in 10ms increments. `{"type":"string"}`                                                                                                                                                      |
| `retrans_timeout`     | No       | 100ms through 42949672.95s in 10ms increments. `{"type":"string"}`                                                                                                                                                      |
| `radius_mac_format`   | No       | `{"type":"string","enum":["XX-XX-XX-XX-XX-XX","XX:XX:XX:XX:XX:XX","XXXXXXXXXXXX","xx-xx-xx-xx-xx-xx","xx:xx:xx:xx:xx:xx","xxxxxxxxxxxx"]}`                                                                              |
| `auth_types`          | No       | `{"type":"string","enum":["dot1x","mac-auth","dot1x,mac-auth","mac-auth,dot1x"]}`                                                                                                                                       |
| `accounting`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                    |
| `interim_update`      | No       | Whole seconds, e.g. 5m or 0s. `{"type":"string"}`                                                                                                                                                                       |
| `mac_auth_mode`       | No       | `{"type":"string","enum":["mac-as-username","mac-as-username-and-password"]}`                                                                                                                                           |
| `guest_vlan_id`       | No       | 1..4094 or none to clear. Incompatible with mac-auth. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}`             |
| `reject_vlan_id`      | No       | VLAN ID 1..4094 or none to clear. Requires bridge VLAN filtering. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}` |
| `server_fail_vlan_id` | No       | VLAN ID 1..4094 or none to clear. Requires bridge VLAN filtering. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}` |
| `reauth_timeout`      | No       | Legacy name for reauth_period. Use none to clear. `{"anyOf":[{"type":"string"},{"type":"string","const":"none"}]}`                                                                                                      |
| `reauth_period`       | No       | RouterOS 7.25+. Positive whole seconds or none to clear. `{"anyOf":[{"type":"string"},{"type":"string","const":"none"}]}`                                                                                               |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                     |
| `copy_from`           | No       | Copy a stable row to an unused interface with disabled=true. Review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                               |
| `interface`           | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                       |
| `disabled`            | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                    |

## list_dot1x_servers

**List 802.1X Server (Authenticator) Entries** · Risk: **read**

Lists all 802.1X authenticator entries (`/interface dot1x server print`). Optionally filter by interface name (`interface_filter`) or restrict output to disabled entries only (`disabled_only=true`). For full detail on a single entry use `get_dot1x_server`. Returns the tabular RouterOS print output including each entry's `.id`, interface, auth-types, and VLAN assignments.

| Parameter          | Required | Definition                           |
| ------------------ | -------- | ------------------------------------ |
| `interface_filter` | No       | `{"type":"string"}`                  |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}` |

## get_dot1x_server

**Get 802.1X Server (Authenticator) Entry Detail** · Risk: **read**

Retrieves full detail of a single 802.1X authenticator entry (`/interface dot1x server print detail`). Accepts either the RouterOS `.id` (e.g. `*1`, from `list_dot1x_servers`) or the interface name (e.g. `ether2`) as `server_id`; Use the exact interface name or the stable ID from the listing. For a summary list of all entries use `list_dot1x_servers`. Returns the detailed entry or a not-found message if no match exists.

| Parameter   | Required | Definition                                                                    |
| ----------- | -------- | ----------------------------------------------------------------------------- |
| `server_id` | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}` |

## update_dot1x_server

**Update 802.1X Server (Authenticator) Entry** · Risk: **write-idempotent**

Modifies an existing 802.1X authenticator entry (`/interface dot1x server set`) identified by interface name or RouterOS `.id`. Pass `server_id` as a `.id` string (starts with `*`, e.g. `*1` — obtain from `list_dot1x_servers`) or as the interface name (e.g. `ether2`). Omit any optional field to leave it unchanged; pass `comment=""` to clear the comment. For creating a new entry use `add_dot1x_server`; for deletion use `remove_dot1x_server`. Returns the updated entry's full detail after the change.

| Parameter             | Required | Definition                                                                                                                                                                                                              |
| --------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                       |
| `auth_timeout`        | No       | 100ms through 42949672.95s in 10ms increments. `{"type":"string"}`                                                                                                                                                      |
| `retrans_timeout`     | No       | 100ms through 42949672.95s in 10ms increments. `{"type":"string"}`                                                                                                                                                      |
| `radius_mac_format`   | No       | `{"type":"string","enum":["XX-XX-XX-XX-XX-XX","XX:XX:XX:XX:XX:XX","XXXXXXXXXXXX","xx-xx-xx-xx-xx-xx","xx:xx:xx:xx:xx:xx","xxxxxxxxxxxx"]}`                                                                              |
| `auth_types`          | No       | `{"type":"string","enum":["dot1x","mac-auth","dot1x,mac-auth","mac-auth,dot1x"]}`                                                                                                                                       |
| `accounting`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                    |
| `interim_update`      | No       | Whole seconds, e.g. 5m or 0s. `{"type":"string"}`                                                                                                                                                                       |
| `mac_auth_mode`       | No       | `{"type":"string","enum":["mac-as-username","mac-as-username-and-password"]}`                                                                                                                                           |
| `guest_vlan_id`       | No       | 1..4094 or none to clear. Incompatible with mac-auth. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}`             |
| `reject_vlan_id`      | No       | VLAN ID 1..4094 or none to clear. Requires bridge VLAN filtering. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}` |
| `server_fail_vlan_id` | No       | VLAN ID 1..4094 or none to clear. Requires bridge VLAN filtering. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4094},{"type":"string","pattern":"^(?:\\d+\|0x[0-9a-fA-F]+)$"},{"type":"string","const":"none"}]}` |
| `reauth_timeout`      | No       | Legacy name for reauth_period. Use none to clear. `{"anyOf":[{"type":"string"},{"type":"string","const":"none"}]}`                                                                                                      |
| `reauth_period`       | No       | RouterOS 7.25+. Positive whole seconds or none to clear. `{"anyOf":[{"type":"string"},{"type":"string","const":"none"}]}`                                                                                               |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                     |
| `unset`               | No       | Clear a guest, reject or server-fail VLAN or the reauthentication period. `{"type":"array","items":{"type":"string"}}`                                                                                                  |
| `server_id`           | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}`                                                                                                                                           |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                    |

## remove_dot1x_server

**Remove 802.1X Server (Authenticator) Entry** · Risk: **destructive**

Permanently removes an 802.1X authenticator entry (`/interface dot1x server remove`) identified by interface name or RouterOS `.id`. Pass `server_id` as a `.id` string (starts with `*`, e.g. `*1` — obtain from `list_dot1x_servers`) or as the interface name (e.g. `ether2`). Resolves exactly one stable ID before deletion and verifies its absence afterwards. For creating an entry use `add_dot1x_server`; for non-destructive disabling use `update_dot1x_server` with `disabled=true`.

| Parameter   | Required | Definition                                                                    |
| ----------- | -------- | ----------------------------------------------------------------------------- |
| `server_id` | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}` |
