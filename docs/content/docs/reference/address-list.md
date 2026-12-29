---
title: "Address Lists"
description: "Firewall address-lists (`/ip firewall address-list`)."
---

## Tools

- [Add grouped IPv4 address-list entries](#add_address_list_group)
- [Copy a firewall rule beside its source](#copy_firewall_rule)
- [Preview conditional cleanup of a temporary group](#preview_address_list_cleanup)
- [Add Firewall Address-List Entry](#add_address_list_entry)
- [List Firewall Address-List Entries](#list_address_lists)
- [Get Firewall Address-List Entry Detail](#get_address_list_entry)
- [Remove Firewall Address-List Entry](#remove_address_list_entry)
- [Enable Firewall Address-List Entry](#enable_address_list_entry)
- [Disable Firewall Address-List Entry](#disable_address_list_entry)

## add_address_list_group

**Add grouped IPv4 address-list entries** · Risk: **write**

Validate a temporary group before writing, then add entries in order. Not atomic. Stops at the first unconfirmed write and reports created IDs and unattempted entries. Reconcile before retrying.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `group`   | Yes      | Unique temporary group marker stored as the exact comment `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `entries` | Yes      | `{"minItems":1,"maxItems":32,"type":"array","items":{"type":"object","properties":{"list":{"type":"string","minLength":1},"address":{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"}]}},"required":["list","address"]}}` |

## copy_firewall_rule

**Copy a firewall rule beside its source** · Risk: **write**

Copy one IPv4 filter or NAT rule using copy-from. Select the stable source ID and placement. Optionally replace the destination list and label the copy for cleanup.

| Parameter          | Required | Definition                                                                                                  |
| ------------------ | -------- | ----------------------------------------------------------------------------------------------------------- |
| `table`            | Yes      | `{"type":"string","enum":["filter","nat"]}`                                                                 |
| `copy_from`        | Yes      | `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`                                                           |
| `placement`        | Yes      | `{"type":"string","enum":["before","after"]}`                                                               |
| `dst_address_list` | No       | `{"type":"string","minLength":1}`                                                                           |
| `group`            | No       | Unique temporary group marker stored as the exact comment `{"type":"string","minLength":1,"maxLength":128}` |

## preview_address_list_cleanup

**Preview conditional cleanup of a temporary group** · Risk: **read**

Check exact group comment, stable IDs and original match fields for address-list entries, filter and NAT rules. Report only matches as candidates. No removal.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `group`   | Yes      | Unique temporary group marker stored as the exact comment `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `targets` | Yes      | `{"minItems":1,"maxItems":32,"type":"array","items":{"anyOf":[{"type":"object","properties":{"list":{"type":"string","minLength":1},"address":{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"}]},"table":{"type":"string","const":"address-list"},"id":{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}},"required":["list","address","table","id"]},{"type":"object","properties":{"table":{"type":"string","enum":["nat","filter"]},"id":{"type":"string","pattern":"^\\*[\\da-fA-F]+$"},"chain":{"type":"string","minLength":1},"action":{"type":"string","minLength":1},"dst_address_list":{"type":"string","minLength":1}},"required":["table","id","chain","action","dst_address_list"]}]}}` |

## add_address_list_entry

**Add Firewall Address-List Entry** · Risk: **write**

Adds an address or subnet to a named IPv4 firewall address-list (`/ip firewall address-list`) — the mechanism for grouping IPs so firewall filter, NAT, and mangle rules can match them via `src-address-list` or `dst-address-list`. Supply a timeout for an expiring entry or dynamic=true for a memory-only entry. Use copy_from with a stable .id to inherit settings. Returns details including the new .id.

| Parameter   | Required | Definition                                                                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`      | Yes      | Address-list name `{"type":"string","minLength":1}`                                                                                                                  |
| `address`   | Yes      | Address, prefix or DNS name. For an IPv4 range supply both full addresses. `{"type":"string","minLength":1}`                                                         |
| `timeout`   | No       | Expiry from 1s through 35w3d13h13m56s, e.g. 1d00:00:00. Use 0s to clear an inherited expiry. `{"type":"string","minLength":1}`                                       |
| `dynamic`   | No       | Keep in memory only, even without an expiry. Dynamic entries cannot be disabled. `{"type":"boolean"}`                                                                |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## list_address_lists

**List Firewall Address-List Entries** · Risk: **read**

Lists all IPv4 firewall address-list entries (`/ip firewall address-list print`) with optional filters — partial list name (`list_filter`), partial address match (`address_filter`), or dynamic-only entries (`dynamic_only`). Set show_ids to retrieve the stable `.id` values needed by get_address_list_entry, remove_address_list_entry, enable_address_list_entry, and disable_address_list_entry. Returns a formatted table of all matching entries.

| Parameter        | Required | Definition                                                                                                          |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `list_filter`    | No       | Partial list-name match `{"type":"string"}`                                                                         |
| `address_filter` | No       | Partial address match `{"type":"string"}`                                                                           |
| `comment_filter` | No       | Partial comment match (regex/substring) `{"type":"string"}`                                                         |
| `dynamic_only`   | No       | Only show dynamically-added entries `{"default":false,"type":"boolean"}`                                            |
| `show_ids`       | No       | Show stable entry IDs instead of row numbers. D marks dynamic entries. Ignored for count_only. `{"type":"boolean"}` |
| `detail`         | No       | Return full detail output including comments and timeouts `{"default":false,"type":"boolean"}`                      |
| `count_only`     | No       | Return only the matching entry count (`count-only`) — fast for large lists `{"default":false,"type":"boolean"}`     |

## get_address_list_entry

**Get Firewall Address-List Entry Detail** · Risk: **read**

Returns full detail for a single IPv4 firewall address-list entry (`/ip firewall address-list print detail`) by its `.id` (e.g. `'*1'`). Use this to inspect one entry precisely; to browse all entries or find `.id` values use list_address_lists instead.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## remove_address_list_entry

**Remove Firewall Address-List Entry** · Risk: **destructive**

Permanently removes an IPv4 firewall address-list entry (`/ip firewall address-list remove`) by its `.id` (e.g. `'*1'`). Confirms the entry exists first (count-only check) and returns an error if not found. To temporarily suspend an entry without deleting it use disable_address_list_entry instead. The `entry_id` is the `.id` from list_address_lists output.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## enable_address_list_entry

**Enable Firewall Address-List Entry** · Risk: **write-idempotent**

Re-activates a disabled IPv4 firewall address-list entry (`/ip firewall address-list enable`) by its `.id` (e.g. `'*1'`), making it visible again to firewall rules that reference the list. Use this to restore an entry suspended with disable_address_list_entry without re-adding it. To delete permanently use remove_address_list_entry. The `entry_id` is the `.id` from list_address_lists output.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |

## disable_address_list_entry

**Disable Firewall Address-List Entry** · Risk: **write-idempotent**

Suspends an IPv4 firewall address-list entry (`/ip firewall address-list disable`) by its `.id` (e.g. `'*1'`), making firewall rules that reference the list ignore this address without removing it. Use enable_address_list_entry to restore it, or remove_address_list_entry to delete it permanently. The `entry_id` is the `.id` from list_address_lists output.

| Parameter  | Required | Definition                                       |
| ---------- | -------- | ------------------------------------------------ |
| `entry_id` | Yes      | Internal entry id, e.g. '*1' `{"type":"string"}` |
