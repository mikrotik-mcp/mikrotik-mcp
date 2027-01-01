---
title: "DHCPv6 Client"
description: "DHCPv6 client: address/prefix delegation requests (`/ipv6 dhcp-client`)."
---

## Tools

- [Add IPv6 DHCP Client](#add_ipv6_dhcp_client)
- [List IPv6 DHCP Clients](#list_ipv6_dhcp_clients)
- [Get IPv6 DHCP Client Details](#get_ipv6_dhcp_client)
- [Release IPv6 DHCP Client Lease](#release_ipv6_dhcp_client)
- [Renew IPv6 DHCP Client Lease](#renew_ipv6_dhcp_client)
- [Remove IPv6 DHCP Client](#remove_ipv6_dhcp_client)

## add_ipv6_dhcp_client

**Add IPv6 DHCP Client** · Risk: **write**

Adds an IPv6 DHCP client (`/ipv6 dhcp-client`) on a named interface so the router can request an IPv6 address and/or delegated prefix from an upstream DHCPv6 server (e.g. an ISP). Use when the router is the DHCP _client_, not the server — for serving IPv6 addresses to downstream hosts use the DHCPv6 server tools. Returns the new client's public details including its `.id` (use that `.id` in get_ipv6_dhcp_client, release_ipv6_dhcp_client, renew_ipv6_dhcp_client, or remove_ipv6_dhcp_client).

Notes:
request: what to ask the server for — 'address', 'prefix', or 'address,prefix' (both), or 'info' for settings only.
pool_name: required when requesting a prefix (the default). The delegated prefix is exposed
as this IPv6 pool (used by '/ipv6 address from-pool').
pool_prefix_length: per-interface prefix length carved from the pool,
e.g. 64.
prefix_hint: hint the desired delegated prefix, e.g. '::/56'.

| Parameter                       | Required | Definition                                                                                                                                                                                    |
| ------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                          |
| `accept_prefix_without_address` | No       | `{"type":"boolean"}`                                                                                                                                                                          |
| `default_route_tables`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                             |
| `prefix_address_lists`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                             |
| `validate_server_duid`          | No       | `{"type":"boolean"}`                                                                                                                                                                          |
| `allow_reconfigure`             | No       | `{"type":"boolean"}`                                                                                                                                                                          |
| `check_gateway`                 | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                        |
| `custom_iana_id`                | No       | Use a 32-bit IAID in decimal or hexadecimal. Unavailable on RouterOS 7.17.2. `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","minLength":1,"maxLength":64}]}` |
| `custom_iapd_id`                | No       | Use a 32-bit IAID in decimal or hexadecimal. Unavailable on RouterOS 7.17.2. `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","minLength":1,"maxLength":64}]}` |
| `interface`                     | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                             |
| `request`                       | No       | Defaults to prefix on new clients. Copies inherit request and pool_name. `{"type":"string","enum":["address","prefix","address,prefix","prefix,address","info"]}`                             |
| `pool_name`                     | No       | Required for prefix delegation. Use request=address or info to omit the pool. `{"type":"string"}`                                                                                             |
| `pool_prefix_length`            | No       | Use 32..128, at least the delegated prefix length. `{"type":"integer","minimum":32,"maximum":128}`                                                                                            |
| `prefix_hint`                   | No       | Hint the desired delegated prefix, e.g. '::/56' `{"type":"string"}`                                                                                                                           |
| `add_default_route`             | No       | `{"type":"string","enum":["yes","no"]}`                                                                                                                                                       |
| `default_route_distance`        | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                |
| `use_peer_dns`                  | No       | `{"type":"boolean"}`                                                                                                                                                                          |
| `rapid_commit`                  | No       | `{"type":"boolean"}`                                                                                                                                                                          |
| `dhcp_options`                  | No       | Comma-separated DHCPv6 client options. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"string"}`                                             |
| `use_interface_duid`            | No       | Use the interface MAC address to generate the DUID instead of the system DUID `{"type":"boolean"}`                                                                                            |
| `custom_duid`                   | No       | Override the DUID with a custom hex value, e.g. '0x00010001...' `{"type":"string"}`                                                                                                           |
| `script`                        | No       | RouterOS script run on lease bind/release/renew events `{"type":"string"}`                                                                                                                    |
| `comment`                       | No       | `{"type":"string"}`                                                                                                                                                                           |
| `disabled`                      | No       | `{"type":"boolean"}`                                                                                                                                                                          |

## list_ipv6_dhcp_clients

**List IPv6 DHCP Clients** · Risk: **read**

Lists all IPv6 DHCP clients (`/ipv6 dhcp-client`) configured on the router — each entry is an interface on which the router requests an IPv6 address or delegated prefix from an upstream DHCPv6 server. Supports filtering by interface name, status (e.g. 'bound', 'searching', 'stopped'), disabled state, or invalid state. Returns all matching client entries with current status and lease/prefix info. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.

| Parameter          | Required | Definition                                                                                                                                                                                                                                                                                        |
| ------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`       | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                                                                                                                        |
| `show_ids`         | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `interface_filter` | No       | Exact interface name. `{"type":"string"}`                                                                                                                                                                                                                                                         |
| `disabled`         | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}`                                                                                                      |
| `invalid`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}`                                                                                                      |
| `dynamic`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}`                                                                                                      |
| `status_filter`    | No       | `{"type":"string","enum":["stopped","searching...","requesting...","bound","renewing...","rebinding...","error","searching","requesting","renewing","rebinding","idle","stopping...","declining...","requesting-info...","confirming...","stopping","declining","requesting-info","confirming"]}` |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                              |
| `invalid_only`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                              |

## get_ipv6_dhcp_client

**Get IPv6 DHCP Client Details** · Risk: **read**

Fetches public detail for a single IPv6 DHCP client (`/ipv6 dhcp-client print detail`) by its `.id` (e.g. '*1') or interface name — the `.id` is available from list_ipv6_dhcp_clients. Returns public details including status, assigned address and delegated prefix. Omits scripts and reconfiguration keys.

| Parameter   | Required | Definition                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `client_id` | Yes      | Stable .id such as *A or exact interface name. ID syntax always addresses the row. `{"type":"string","minLength":1}` |

## release_ipv6_dhcp_client

**Release IPv6 DHCP Client Lease** · Risk: **write-idempotent**

Releases the current IPv6 DHCP address/prefix lease for a client (`/ipv6 dhcp-client release`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. The client gives up its assigned addresses and prefixes, notifies the server and starts soliciting again. This can interrupt connectivity. Use renew_ipv6_dhcp_client to refresh the assignment in place.

| Parameter   | Required | Definition                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `client_id` | Yes      | Stable .id such as *A or exact interface name. ID syntax always addresses the row. `{"type":"string","minLength":1}` |

## renew_ipv6_dhcp_client

**Renew IPv6 DHCP Client Lease** · Risk: **write-idempotent**

Renews the IPv6 DHCP address/prefix lease for a client (`/ipv6 dhcp-client renew`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. Sends a DHCPv6 RENEW message to refresh the assignment without releasing it first. To give up the lease first use release_ipv6_dhcp_client.

| Parameter   | Required | Definition                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `client_id` | Yes      | Stable .id such as *A or exact interface name. ID syntax always addresses the row. `{"type":"string","minLength":1}` |

## remove_ipv6_dhcp_client

**Remove IPv6 DHCP Client** · Risk: **destructive**

Permanently deletes an IPv6 DHCP client entry (`/ipv6 dhcp-client remove`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. After removal the router will no longer request IPv6 address or prefix on that interface. Confirms existence before attempting removal and returns an error if the client is not found.

| Parameter   | Required | Definition                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `client_id` | Yes      | Stable .id such as *A or exact interface name. ID syntax always addresses the row. `{"type":"string","minLength":1}` |
