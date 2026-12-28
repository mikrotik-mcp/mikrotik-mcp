---
title: "IPv6 Firewall — Address List"
description: "IPv6 firewall address-lists (`/ipv6 firewall address-list`)."
---

## Tools

- [Add IPv6 Firewall Address-List Entry](#add_ipv6_address_list_entry)
- [List IPv6 Firewall Address-List Entries](#list_ipv6_address_lists)
- [Get IPv6 Firewall Address-List Entry](#get_ipv6_address_list_entry)
- [Remove IPv6 Firewall Address-List Entry](#remove_ipv6_address_list_entry)
- [Enable IPv6 Firewall Address-List Entry](#enable_ipv6_address_list_entry)
- [Disable IPv6 Firewall Address-List Entry](#disable_ipv6_address_list_entry)

## add_ipv6_address_list_entry

**Add IPv6 Firewall Address-List Entry** · Risk: **write**

Adds an IPv6 address or prefix to a named group (`/ipv6 firewall address-list`) referenced by IPv6 filter, mangle, NAT, and raw rules — use this to build blocklists, allowlists, or dynamic-population targets for IPv6 traffic. For IPv4 address lists use `add_address_list_entry`. Supply a timeout for an expiring entry or dynamic=true for a memory-only entry. Use copy_from with a stable .id to inherit settings. Returns details including the new .id.

| Parameter   | Required | Definition                                                                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`      | Yes      | Address-list name `{"type":"string","minLength":1}`                                                                                                                  |
| `address`   | Yes      | Address, subnet or DNS name to add `{"type":"string","minLength":1}`                                                                                                 |
| `timeout`   | No       | Expiry, e.g. 1d00:00:00. Use 0s to clear an inherited expiry. `{"type":"string","minLength":1}`                                                                      |
| `dynamic`   | No       | Keep in memory only, even without an expiry. Dynamic entries cannot be disabled. `{"type":"boolean"}`                                                                |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## list_ipv6_address_lists

**List IPv6 Firewall Address-List Entries** · Risk: **read**

Lists all IPv6 firewall address-list entries (`/ipv6 firewall address-list`) — both static and dynamically-populated — used as named groups by IPv6 filter, mangle, NAT, and raw rules. For IPv4 address lists use `list_address_lists`. Optionally filter by partial list name (`list_filter`), partial address (`address_filter`), or restrict to dynamic-only entries (`dynamic_only`). Returns a table of matching entries with their `.id`, list name, address, timeout, and status.

| Parameter        | Required | Definition                                                               |
| ---------------- | -------- | ------------------------------------------------------------------------ |
| `list_filter`    | No       | Partial list-name match `{"type":"string"}`                              |
| `address_filter` | No       | Partial address match `{"type":"string"}`                                |
| `dynamic_only`   | No       | Only show dynamically-added entries `{"default":false,"type":"boolean"}` |

## get_ipv6_address_list_entry

**Get IPv6 Firewall Address-List Entry** · Risk: **read**

Retrieves full detail for a single IPv6 firewall address-list entry (`/ipv6 firewall address-list print detail`) by its `.id`. Use to inspect one specific entry; to browse all entries use `list_ipv6_address_lists`. For IPv4 address-list entries use `get_address_list_entry`. `entry_id` takes the `.id` (e.g. `*1`) returned by `list_ipv6_address_lists`. Returns the full entry detail including list name, address, timeout, comment, and dynamic/disabled flags.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## remove_ipv6_address_list_entry

**Remove IPv6 Firewall Address-List Entry** · Risk: **destructive**

Permanently deletes an IPv6 firewall address-list entry (`/ipv6 firewall address-list remove`) by its `.id`. Use when an address/prefix should no longer belong to the named group. To temporarily suppress the entry without deleting it use `disable_ipv6_address_list_entry`; for IPv4 address-list removal use the equivalent IPv4 tool. Verifies existence before removing; `entry_id` takes the `.id` (e.g. `*1`) from `list_ipv6_address_lists`.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## enable_ipv6_address_list_entry

**Enable IPv6 Firewall Address-List Entry** · Risk: **write-idempotent**

Re-activates a disabled IPv6 firewall address-list entry (`/ipv6 firewall address-list enable`) by its `.id`, making it visible to IPv6 firewall rules again. Counterpart to `disable_ipv6_address_list_entry`. `entry_id` takes the `.id` (e.g. `*1`) from `list_ipv6_address_lists`. Returns confirmation of the enabled state.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## disable_ipv6_address_list_entry

**Disable IPv6 Firewall Address-List Entry** · Risk: **write-idempotent**

Deactivates an IPv6 firewall address-list entry (`/ipv6 firewall address-list disable`) by its `.id` without deleting it — IPv6 firewall rules referencing the list will no longer match this address while it is disabled. To permanently delete the entry use `remove_ipv6_address_list_entry`; to re-activate use `enable_ipv6_address_list_entry`. `entry_id` takes the `.id` (e.g. `*1`) from `list_ipv6_address_lists`. Returns confirmation of the disabled state.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |
