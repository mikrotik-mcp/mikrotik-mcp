---
title: "IP Addresses"
description: "Interface IP addressing (`/ip address`)."
---

## Tools

- [Add IPv4 Address to Interface](#add_ip_address)
- [List IPv4 Addresses](#list_ip_addresses)
- [Get IPv4 Address Details](#get_ip_address)
- [Update IPv4 Address](#update_ip_address)
- [Remove IPv4 Address](#remove_ip_address)

## add_ip_address

**Add IPv4 Address to Interface** · Risk: **write**

Assigns an IPv4 address to an interface (`/ip address add`). Use this to add a CIDR address (e.g. '192.168.1.1/24') as the router's own address on a network segment — sets the interface's local address, optional network, and broadcast. For IPv6 use add_ipv6_address. Before creating, this checks the existing `/ip address` list and REFUSES to add an address that duplicates or overlaps an already-assigned subnet, returning the conflicting entries so you can pick a non-overlapping address. To intentionally add an overlapping/secondary address, set `allow_overlap: true`. Use the complete interface name. A bare address copied without netmask inherits the source prefix. Returns the new `.id` and, for direct creation, its details.

| Parameter       | Required | Definition                                                                                                                                                                                                                                       |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy_from`     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                             |
| `netmask`       | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                     |
| `address`       | Yes      | IPv4 with a separate netmask, or CIDR such as '192.168.1.1/24' `{"type":"string"}`                                                                                                                                                               |
| `interface`     | Yes      | `{"type":"string"}`                                                                                                                                                                                                                              |
| `network`       | No       | `{"type":"string"}`                                                                                                                                                                                                                              |
| `broadcast`     | No       | Legacy field. CHR 7.25.3 accepts it but reports no broadcast value. `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}` |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                                                                                              |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                             |
| `allow_overlap` | No       | Bypass the duplicate/overlap guard to add a secondary address in an existing subnet `{"default":false,"type":"boolean"}`                                                                                                                         |

## list_ip_addresses

**List IPv4 Addresses** · Risk: **read**

Lists IPv4 interface address assignments (`/ip address print`). Use this to enumerate which addresses are bound to which interfaces, or to find `.id` values needed by get_ip_address and remove_ip_address. Supports filtering by interface name (interface_filter), address pattern (address_filter), network (network_filter), disabled-only, or dynamic-only. For IPv6 use list_ipv6_addresses. Returns all matching entries with address/prefix, interface, network, flags and IDs by default. Use actual_interface for the effective port or bridge, vrf for the routing instance and disabled, dynamic, invalid or slave for explicit flag comparisons.

| Parameter          | Required | Definition                                                                                                                                                                                   |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`       | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                   |
| `show_ids`         | No       | Include RouterOS IDs. Defaults to true except in value-list, which omits IDs. `{"type":"boolean"}`                                                                                           |
| `exact_address`    | No       | Exact address and prefix. Omit address_filter. `{"type":"string","minLength":1}`                                                                                                             |
| `interface_filter` | No       | Exact configured interface name. `{"type":"string"}`                                                                                                                                         |
| `actual_interface` | No       | Exact effective interface, such as a bridge for an address configured on a member port. `{"type":"string","minLength":1}`                                                                    |
| `vrf`              | No       | Exact VRF name. `{"type":"string","minLength":1}`                                                                                                                                            |
| `address_filter`   | No       | `{"type":"string"}`                                                                                                                                                                          |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |
| `dynamic_only`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |
| `disabled`         | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `dynamic`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `invalid`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `slave`            | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `network_filter`   | No       | `{"type":"string"}`                                                                                                                                                                          |

## get_ip_address

**Get IPv4 Address Details** · Risk: **read**

Retrieves full detail for a single IPv4 address entry (`/ip address print detail`). Accepts either a RouterOS `.id` (e.g. '*1', obtained from list_ip_addresses) or the dotted-decimal CIDR address string (e.g. '192.168.1.1/24'). Use this to inspect one specific assignment rather than the full list. For IPv6 use get_ipv6_address. Returns the complete record including interface, network, flags, and `.id`.

| Parameter    | Required | Definition                                                        |
| ------------ | -------- | ----------------------------------------------------------------- |
| `address_id` | Yes      | RouterOS .id (e.g. '*1') or the address value `{"type":"string"}` |

## update_ip_address

**Update IPv4 Address** · Risk: **write-idempotent**

Modifies an existing IPv4 address assignment (`/ip address set`) without deleting and recreating it. Accepts either a RouterOS `.id` (e.g. '*1') or the current CIDR address (e.g. '192.168.1.1/24'). Change address, interface, network, comment, or disabled state.

| Parameter    | Required | Definition                                                                                                                                                                                                                                                   |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `broadcast`  | No       | Legacy field. CHR 7.25.3 accepts it but reports no broadcast value. `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`             |
| `netmask`    | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `address_id` | Yes      | RouterOS .id (e.g. '*1') or current CIDR address `{"type":"string"}`                                                                                                                                                                                         |
| `address`    | No       | New CIDR address, e.g. '192.168.1.2/24' `{"type":"string"}`                                                                                                                                                                                                  |
| `interface`  | No       | New interface name `{"type":"string"}`                                                                                                                                                                                                                       |
| `network`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`      | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_ip_address

**Remove IPv4 Address** · Risk: **destructive**

Removes an IPv4 interface address from the device (`/ip address remove`). Accepts either a RouterOS `.id` (e.g. '*1', from list_ip_addresses) or the CIDR address value (e.g. '192.168.1.1/24'); performs an existence check before deletion and returns a not-found message if the entry is absent. For IPv6 use remove_ipv6_address. Returns confirmation of successful removal.

| Parameter    | Required | Definition          |
| ------------ | -------- | ------------------- |
| `address_id` | Yes      | `{"type":"string"}` |
