---
title: "DHCPv6 Server"
description: "DHCPv6 server, static bindings and custom options (`/ipv6 dhcp-server`)."
---

## Tools

- [Create IPv6 DHCP Server](#create_ipv6_dhcp_server)
- [List IPv6 DHCP Servers](#list_ipv6_dhcp_servers)
- [Get IPv6 DHCP Server Details](#get_ipv6_dhcp_server)
- [Remove IPv6 DHCP Server](#remove_ipv6_dhcp_server)
- [Add IPv6 DHCP Server Binding](#add_ipv6_dhcp_binding)
- [List IPv6 DHCP Server Bindings](#list_ipv6_dhcp_bindings)
- [Remove IPv6 DHCP Server Binding](#remove_ipv6_dhcp_binding)
- [Add IPv6 DHCP Server Option](#add_ipv6_dhcp_option)
- [List IPv6 DHCP Server Options](#list_ipv6_dhcp_options)
- [Remove IPv6 DHCP Server Option](#remove_ipv6_dhcp_option)

## create_ipv6_dhcp_server

**Create IPv6 DHCP Server** · Risk: **write**

Creates an IPv6 DHCPv6 server instance (`/ipv6 dhcp-server`) bound to a network interface, delegating prefixes or addresses from a named IPv6 pool. Use this to provision stateful DHCPv6 service on an interface. For IPv4 DHCP use create_dhcp_server; for pinning a prefix to a known client by DUID use add_ipv6_dhcp_binding. Returns public details including the created server's `.id` and omits event scripts.

Argument notes:
Set prefix_pool for delegated prefixes. RouterOS 7 also supports address_pool for addresses. On RouterOS 6 use only prefix_pool, sent as address-pool.
lease_time: RouterOS duration string e.g. '1d', '12h', '30m'.
rapid_commit: enable 2-message (Solicit/Reply) exchange.
preference: server preference (0-255) used in multi-server deployments.
dhcp_option: ordered list of DHCPv6 options or option sets. Use stable IDs for shared names.

| Parameter                | Required | Definition                                                                                                                                                                       |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`              | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`             |
| `prefix_pool`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                |
| `use_reconfigure`        | No       | `{"type":"boolean"}`                                                                                                                                                             |
| `address_lists`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                |
| `insert_queue_before`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                |
| `ignore_ia_na_bindings`  | No       | `{"type":"boolean"}`                                                                                                                                                             |
| `name`                   | Yes      | `{"type":"string"}`                                                                                                                                                              |
| `interface`              | Yes      | `{"type":"string"}`                                                                                                                                                              |
| `address_pool`           | No       | IPv6 address pool. RouterOS defaults to static-only. `{"type":"string","minLength":1}`                                                                                           |
| `lease_time`             | No       | Use 3d or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                              |
| `binding_script`         | No       | `{"type":"string"}`                                                                                                                                                              |
| `rapid_commit`           | No       | `{"type":"boolean"}`                                                                                                                                                             |
| `dns_none`               | No       | `{"type":"boolean"}`                                                                                                                                                             |
| `add_dns_entries`        | No       | RouterOS 7.25+ create AAAA DNS entries for client FQDNs `{"type":"boolean"}`                                                                                                     |
| `add_dns_entries_suffix` | No       | Suffix for dynamically created DHCPv6 DNS entries `{"type":"string"}`                                                                                                            |
| `preference`             | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                   |
| `route_distance`         | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                   |
| `use_radius`             | No       | Use RADIUS for leases, or accounting for accounting only `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no","accounting"]}]}`                                     |
| `allow_dual_stack_queue` | No       | Share a simple queue with the client's IPv4 DHCP lease `{"type":"boolean"}`                                                                                                      |
| `parent_queue`           | No       | Parent queue for dynamically created simple queues `{"type":"string"}`                                                                                                           |
| `dhcp_option`            | No       | DHCPv6 options or option sets. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"array","items":{"type":"string","minLength":1}}` |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                              |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                             |

## list_ipv6_dhcp_servers

**List IPv6 DHCP Servers** · Risk: **read**

Lists all IPv6 DHCPv6 server instances (`/ipv6 dhcp-server`) configured on the device. Use to discover which interfaces have DHCPv6 service, their associated pools, and enabled/invalid status. For full detail on a single server use get_ipv6_dhcp_server; for client prefix assignments use list_ipv6_dhcp_bindings. Returns all matching server entries; filterable by name, interface, disabled-only, or invalid-only. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.

| Parameter          | Required | Definition                                                                                                                                                                                   |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`       | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                   |
| `show_ids`         | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                                                                                            |
| `interface_filter` | No       | Exact interface name. `{"type":"string"}`                                                                                                                                                    |
| `disabled`         | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `invalid`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `exact_name`       | No       | Exact name. Omit name_filter. `{"type":"string","minLength":1}`                                                                                                                              |
| `name_filter`      | No       | RouterOS name pattern. Omit exact_name. `{"type":"string"}`                                                                                                                                  |
| `dynamic`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |
| `invalid_only`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |

## get_ipv6_dhcp_server

**Get IPv6 DHCP Server Details** · Risk: **read**

Retrieves public configuration details for one named DHCPv6 server (`/ipv6 dhcp-server print detail`). Includes pool settings and omits the binding script. For all servers use list_ipv6_dhcp_servers; for client prefix assignments on this server use list_ipv6_dhcp_bindings. Returns the server's detailed configuration or a not-found message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## remove_ipv6_dhcp_server

**Remove IPv6 DHCP Server** · Risk: **destructive**

Permanently deletes a named IPv6 DHCPv6 server instance (`/ipv6 dhcp-server remove`) after confirming it exists. Removing the server stops DHCPv6 service on the bound interface but does not automatically remove its bindings or option definitions. For removing static/dynamic prefix assignments use remove_ipv6_dhcp_binding; for removing option definitions use remove_ipv6_dhcp_option. Returns a success or not-found message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## add_ipv6_dhcp_binding

**Add IPv6 DHCP Server Binding** · Risk: **write**

Creates a static IPv6 DHCPv6 server binding (`/ipv6 dhcp-server binding add`) that pins a delegated prefix or specific IPv6 address to a client identified by its DUID and IAID. Use to ensure a known client always receives the same prefix/address assignment. The binding references a server created by create_ipv6_dhcp_server; for viewing all bindings use list_ipv6_dhcp_bindings. Returns the created binding's detail or a completion notice.

Argument notes:
duid: client DHCP Unique Identifier (required) — the binding matches on this.
prefix: delegated prefix e.g. '2001:db8:1::/64'.
address: specific IPv6 address to assign (alternative to prefix).
iaid: Required unless inherited from copy_from. Accepts decimal or 0x-prefixed values.
server: target DHCPv6 server name, or 'all' to match any server.
life_time: RouterOS duration string e.g. '1d', '12h'.

| Parameter                | Required | Definition                                                                                                                                                                     |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy_from`              | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`           |
| `address_lists`          | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `dhcp_option`            | No       | Comma-separated DHCPv6 options or sets. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"string"}`                             |
| `insert_queue_before`    | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `parent_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `queue_type`             | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `rate_limit`             | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `allow_dual_stack_queue` | No       | `{"type":"boolean"}`                                                                                                                                                           |
| `address`                | No       | Assigned IPv6 address, if any `{"type":"string"}`                                                                                                                              |
| `ia_type`                | No       | `{"type":"string","enum":["na","pd"]}`                                                                                                                                         |
| `prefix_pool`            | No       | `{"type":"string","minLength":1}`                                                                                                                                              |
| `prefix`                 | No       | Delegated prefix, e.g. '2001:db8:1::/64' `{"type":"string"}`                                                                                                                   |
| `duid`                   | Yes      | Client DUID the binding matches `{"type":"string","minLength":1}`                                                                                                              |
| `iaid`                   | No       | Identity association ID. Required unless copying. `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:[0-9]+\|0x[0-9a-fA-F]+)$"}]}` |
| `server`                 | No       | DHCPv6 server name, or 'all' `{"type":"string"}`                                                                                                                               |
| `life_time`              | No       | `{"type":"string"}`                                                                                                                                                            |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                            |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                           |

## list_ipv6_dhcp_bindings

**List IPv6 DHCP Server Bindings** · Risk: **read**

Lists IPv6 DHCPv6 server bindings (`/ipv6 dhcp-server binding`) — both static (manually created via add_ipv6_dhcp_binding) and dynamic (auto-leased) client prefix/address assignments. Use to audit which clients have received delegated prefixes and inspect DUID-to-prefix mappings. For server configuration detail use get_ipv6_dhcp_server; to delete a binding use remove_ipv6_dhcp_binding. Use duid and iaid together for an exact association. Use duid_filter alone for a pattern.

| Parameter       | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server_filter` | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `duid_filter`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `dynamic_only`  | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `duid`          | No       | Exact DUID including the 0x prefix. Omit duid_filter. `{"type":"string","pattern":"^0x(?:[\\da-fA-F]{2})+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `iaid`          | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:[0-9]+\|0x[0-9a-fA-F]+)$"}]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ia_type`       | No       | `{"type":"string","enum":["pd","na"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `address`       | No       | `{"anyOf":[{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]}` |
| `status`        | No       | `{"type":"string","enum":["waiting","offered","bound"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `print_mode`    | No       | Default detail. Active changes columns and keeps waiting rows. Terse shows up to 100 matches and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list","active"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `show_ids`      | No       | Include RouterOS IDs. Defaults to true except in value-list, which omits IDs. `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `dynamic`       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## remove_ipv6_dhcp_binding

**Remove IPv6 DHCP Server Binding** · Risk: **destructive**

Permanently deletes an IPv6 DHCPv6 server binding (`/ipv6 dhcp-server binding remove`) identified by its RouterOS `.id` or by its client DUID. Use to revoke a static prefix assignment or clear a stale dynamic lease. The `.id` comes from list_ipv6_dhcp_bindings; supply either `.id` (e.g. '*1') or a DUID string — use an ID if the client has multiple bindings. To remove the server itself use remove_ipv6_dhcp_server. Returns a success or not-found message.

| Parameter    | Required | Definition                                               |
| ------------ | -------- | -------------------------------------------------------- |
| `binding_id` | Yes      | RouterOS .id (e.g. '*1') or the DUID `{"type":"string"}` |

## add_ipv6_dhcp_option

**Add IPv6 DHCP Server Option** · Risk: **write**

Defines a named custom IPv6 DHCPv6 option (`/ipv6 dhcp-server option add`) by numeric option code and value. Use to configure vendor-specific or non-standard DHCPv6 options that can then be referenced by name in create_ipv6_dhcp_server via the `dhcp_option` field. For viewing existing options use list_ipv6_dhcp_options; to delete one use remove_ipv6_dhcp_option. Returns the created option's detail or a completion notice.

Argument notes:
code: 1..65535 (e.g. 23 for DNS servers). Omit only when copying to inherit the source code.
value: use '0x...' for raw hex. Pass an empty string to clear a copied value.

| Parameter   | Required | Definition                                                                                                                                                                            |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                  |
| `name`      | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                     |
| `code`      | No       | Use 1..65535 in decimal, scaled or hex notation. Required unless copying. `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string","minLength":1,"maxLength":64}]}` |
| `value`     | No       | Option value (use '0x...' for raw hex) `{"type":"string"}`                                                                                                                            |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                                   |

## list_ipv6_dhcp_options

**List IPv6 DHCP Server Options** · Risk: **read**

Lists all named custom IPv6 DHCPv6 option definitions (`/ipv6 dhcp-server option`) on the device. Use to audit available option codes and values before referencing them in DHCPv6 server configurations via the `dhcp_option` field of create_ipv6_dhcp_server. To add a new option use add_ipv6_dhcp_option; to delete one use remove_ipv6_dhcp_option. Returns all matching option definitions; filterable by name substring.

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |

## remove_ipv6_dhcp_option

**Remove IPv6 DHCP Server Option** · Risk: **destructive**

Permanently deletes a named custom IPv6 DHCPv6 option definition (`/ipv6 dhcp-server option remove`) after confirming it exists. Note: removing an option that is still referenced by an active server's `dhcp_option` list will affect that server's advertised options. For listing existing options use list_ipv6_dhcp_options; to add options use add_ipv6_dhcp_option. Returns a success or not-found message.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}` |
