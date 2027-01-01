---
title: "RIP"
description: "RIP instances, interface-templates, static + dynamic neighbors (`/routing rip`)."
---

## Tools

- [List RIP Instances](#list_rip_instances)
- [Add RIP Instance](#add_rip_instance)
- [Update RIP Instance](#update_rip_instance)
- [Remove RIP Instance](#remove_rip_instance)
- [List RIP Interface Templates](#list_rip_interface_templates)
- [Add RIP Interface Template](#add_rip_interface_template)
- [Remove RIP Interface Template](#remove_rip_interface_template)
- [List RIP Static Neighbors](#list_rip_static_neighbors)
- [Add RIP Static Neighbor](#add_rip_static_neighbor)
- [Remove RIP Static Neighbor](#remove_rip_static_neighbor)
- [List Active RIP Neighbors](#list_rip_neighbors)

## list_rip_instances

**List RIP Instances** · Risk: **read**

List RIP process instances (`/routing rip instance`) — each instance is a RIPv2 or RIPng process with its own address family, redistribution policy, and import/export filter chains. Use before creating or updating an instance with add_rip_instance or update_rip_instance. For OSPF use the OSPF tools; for BGP use list_bgp_connections; for static routes use list_routes. Returns all instance details including stable ID, VRF, redistribution config, and enabled/disabled state. RouterOS 6 returns the global RIP configuration.

No tool-specific parameters.

## add_rip_instance

**Add RIP Instance** · Risk: **write**

Create a RIP process instance (`/routing rip instance add`) — the top-level RIPv2 process object that governs route redistribution and filter chains. Required before attaching interfaces with add_rip_interface_template. `redistribute` is a comma-separated list (e.g. "connected,static,ospf,bgp"); `originate_default` accepts never, if-installed, or always; `afi` selects IPv4 or IPv6. Filter chains reference /routing filter. For OSPF use the OSPF tools; for BGP use add_bgp_connection. Returns the created instance's detail including its name. Requires RouterOS v7 with the routing package.

| Parameter           | Required | Definition                                                                                                                                                                      |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`         | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`            |
| `name`              | Yes      | Instance name. Prefer a unique name. `{"type":"string","minLength":1}`                                                                                                          |
| `afi`               | No       | `{"type":"string","enum":["ip","ipv6"]}`                                                                                                                                        |
| `route_timeout`     | No       | Whole seconds (5..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":5,"maximum":1800},{"type":"string","maxLength":48}]}`                   |
| `route_gc_timeout`  | No       | Whole seconds (5..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":5,"maximum":1800},{"type":"string","maxLength":48}]}`                   |
| `update_interval`   | No       | Whole seconds (1..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":1,"maximum":1800},{"type":"string","maxLength":48}]}`                   |
| `out_filter_select` | No       | `{"type":"string","minLength":1}`                                                                                                                                               |
| `router_id`         | No       | Omit on 7.17.2 and 7.25 or later. `{"type":"string","minLength":1}`                                                                                                             |
| `vrf`               | No       | `{"type":"string","minLength":1}`                                                                                                                                               |
| `routing_table`     | No       | Exact routing table name. `{"type":"string","minLength":1}`                                                                                                                     |
| `redistribute`      | No       | Comma-separated RIP route sources from connected, static, rip, ospf, isis, bgp, vpn, dhcp, fantasy, modem, bgp-mpls-vpn, slaac. Empty text clears the list. `{"type":"string"}` |
| `in_filter_chain`   | No       | `{"type":"string"}`                                                                                                                                                             |
| `out_filter_chain`  | No       | `{"type":"string"}`                                                                                                                                                             |
| `originate_default` | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                                    |
| `comment`           | No       | Omit on 7.17.2 and 7.25 or later. `{"type":"string"}`                                                                                                                           |
| `disabled`          | No       | `{"type":"boolean"}`                                                                                                                                                            |

## update_rip_instance

**Update RIP Instance** · Risk: **write-idempotent**

Modify an existing RIP process instance (`/routing rip instance set`) identified by its current name. Supply new_name to rename it. Use to change redistribution policy, filter chains, address family, or enabled/disabled state without recreating the instance. Obtain the name from list_rip_instances. For creating a new instance use add_rip_instance; for removing one use remove_rip_instance. Returns the updated instance's detail. Requires RouterOS v7 with the routing package.

| Parameter           | Required | Definition                                                                                                                                                                                                                                              |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | Yes      | Current RIP instance name. `{"type":"string","minLength":1}`                                                                                                                                                                                            |
| `instance_id`       | No       | Stable .id from list_rip_instances. Required for repeated names. Both the ID and name must match. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                     |
| `new_name`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                       |
| `afi`               | No       | `{"type":"string","enum":["ip","ipv6"]}`                                                                                                                                                                                                                |
| `route_timeout`     | No       | Whole seconds (5..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":5,"maximum":1800},{"type":"string","maxLength":48}]}`                                                                                           |
| `route_gc_timeout`  | No       | Whole seconds (5..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":5,"maximum":1800},{"type":"string","maxLength":48}]}`                                                                                           |
| `update_interval`   | No       | Whole seconds (1..1800) or an equivalent duration such as 1m30s. `{"anyOf":[{"type":"integer","minimum":1,"maximum":1800},{"type":"string","maxLength":48}]}`                                                                                           |
| `out_filter_select` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                       |
| `router_id`         | No       | Omit on 7.17.2 and 7.25 or later. `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `vrf`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                       |
| `routing_table`     | No       | Exact routing table name. `{"type":"string","minLength":1}`                                                                                                                                                                                             |
| `redistribute`      | No       | Comma-separated RIP route sources from connected, static, rip, ospf, isis, bgp, vpn, dhcp, fantasy, modem, bgp-mpls-vpn, slaac. Empty text clears the list. `{"type":"string"}`                                                                         |
| `in_filter_chain`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                     |
| `out_filter_chain`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                     |
| `originate_default` | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                                                                                                            |
| `comment`           | No       | Omit on 7.17.2 and 7.25 or later. `{"type":"string"}`                                                                                                                                                                                                   |
| `disabled`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                    |
| `unset`             | No       | Clear one or more overrides. Choose from in-filter-chain, originate-default, out-filter-chain, out-filter-select, redistribute, routing-table. Snake case is also accepted. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_rip_instance

**Remove RIP Instance** · Risk: **destructive**

Delete a RIP process instance (`/routing rip instance remove`) by its name, removing the process and all associated routing state. Obtain the name from list_rip_instances. Remove associated interface templates first with remove_rip_interface_template to avoid orphaned entries. To disable without deleting use update_rip_instance with disabled=true. Requires RouterOS v7 with the routing package.

| Parameter     | Required | Definition                                                                                                                                          |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Yes      | Current RIP instance name. `{"type":"string","minLength":1}`                                                                                        |
| `instance_id` | No       | Stable .id from list_rip_instances. Required for repeated names. Both the ID and name must match. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## list_rip_interface_templates

**List RIP Interface Templates** · Risk: **read**

List RIP interface templates (`/routing rip interface-template`) — records that bind one or more interfaces to a RIP instance and set per-link options such as passive mode and authentication key-chain. Use to inspect which interfaces participate in RIP before adding or removing templates with add_rip_interface_template or remove_rip_interface_template. For static unicast neighbors use list_rip_static_neighbors; for discovered active peers use list_rip_neighbors. Returns all templates with their instance, interface(s), passive, key-chain, and enabled/disabled state. RouterOS 6 lists RIP interfaces. Use the stable ID for removal.

No tool-specific parameters.

## add_rip_interface_template

**Add RIP Interface Template** · Risk: **write**

Bind interfaces to a RIP instance (`/routing rip interface-template add`) so they participate in RIP route advertisement. The `instance` must already exist — create it first with add_rip_instance. `passive=true` suppresses outbound RIP updates while still receiving; `key_chain` names a /routing rip keys chain for MD5 authentication. For static unicast neighbors on non-broadcast links use add_rip_static_neighbor instead. Returns the new template's .id. On RouterOS 6 use the default instance and one interface or all.

| Parameter          | Required | Definition                                                                                                                                                                                                                                         |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`        | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                               |
| `source_addresses` | No       | Comma-separated IPv4 or IPv6 addresses without prefixes or interface suffixes. RouterOS 7 allows these without interfaces. Empty text clears the list on copy. `{"type":"string"}`                                                                 |
| `use_bfd`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                               |
| `cost`             | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                              |
| `password`         | No       | Plain-text RIP authentication. The password travels unencrypted. `{"type":"string","minLength":1,"maxLength":16}`                                                                                                                                  |
| `instance`         | Yes      | RIP instance name `{"type":"string"}`                                                                                                                                                                                                              |
| `interfaces`       | No       | Comma-separated exact interface names, list names or stable IDs. Omit to inherit on copy. An empty string clears the list. RouterOS 6 requires one interface or all. `{"type":"string","pattern":"^(?:\\s*[^,\\s][^,]*(?:,\\s*[^,\\s][^,]*)*)?$"}` |
| `mode`             | No       | `{"type":"string","enum":["passive","strict"]}`                                                                                                                                                                                                    |
| `passive`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                               |
| `split_horizon`    | No       | Enable split-horizon loop prevention `{"type":"boolean"}`                                                                                                                                                                                          |
| `poison_reverse`   | No       | Advertise back with infinite metric `{"type":"boolean"}`                                                                                                                                                                                           |
| `key_chain`        | No       | Exact name of a chain with an enabled RIP key. On RouterOS 7 the chain takes precedence when password is also supplied. `{"type":"string","minLength":1}`                                                                                          |
| `comment`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                |
| `disabled`         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                               |

## remove_rip_interface_template

**Remove RIP Interface Template** · Risk: **destructive**

Remove a RIP interface template (`/routing rip interface-template remove`) by its `.id`, detaching the bound interfaces from the RIP instance. Obtain the `.id` from list_rip_interface_templates. To re-configure instead of removing, delete and recreate with add_rip_interface_template. Requires RouterOS v7 with the routing package.

| Parameter     | Required | Definition                                                                                                             |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `template_id` | Yes      | One stable .id or zero-based row position. Prefer the .id. `{"type":"string","pattern":"^(?:\\*[0-9a-fA-F]+\|\\d+)$"}` |

## list_rip_static_neighbors

**List RIP Static Neighbors** · Risk: **read**

List manually configured RIP static neighbors (`/routing rip static-neighbor`) — IPv4 or IPv6 unicast targets for RIP updates on non-broadcast or point-to-point links where multicast does not reach. Use before adding or removing entries with add_rip_static_neighbor or remove_rip_static_neighbor. For dynamically discovered active peers see list_rip_neighbors; for interface participation config see list_rip_interface_templates. Returns stable ID, address, instance and enabled state. RouterOS 6 uses /routing rip neighbor.

No tool-specific parameters.

## add_rip_static_neighbor

**Add RIP Static Neighbor** · Risk: **write**

Add a static RIP neighbor entry (`/routing rip static-neighbor add`) to unicast RIP updates to a specific IPv4 or IPv6 address, optionally scoped with %interface. RouterOS 6 accepts only an unscoped IPv4 address. Optionally select a RIP instance by name (obtain from list_rip_instances). For multicast-reachable peers, binding an interface with add_rip_interface_template is sufficient. Returns a confirmation message on success.

| Parameter   | Required | Definition                                                                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `address`   | Yes      | A complete IPv4 or IPv6 address with an optional %interface suffix. `{"type":"string"}`                                                                              |
| `instance`  | No       | RIP instance name `{"type":"string"}`                                                                                                                                |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                 |

## remove_rip_static_neighbor

**Remove RIP Static Neighbor** · Risk: **destructive**

Delete a static RIP neighbor entry (`/routing rip static-neighbor remove`) by its `.id`, stopping unicast RIP updates to that peer. Obtain the `.id` from list_rip_static_neighbors. The link itself is unaffected. On RouterOS 6 this removes a /routing rip neighbor.

| Parameter     | Required | Definition                                                                                                             |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `neighbor_id` | Yes      | One stable .id or zero-based row position. Prefer the .id. `{"type":"string","pattern":"^(?:\\*[0-9a-fA-F]+\|\\d+)$"}` |

## list_rip_neighbors

**List Active RIP Neighbors** · Risk: **read**

List dynamically discovered RIP peers (`/routing rip neighbor`) — read-only operational state showing which IPv4 peers this router is currently exchanging routes with, including last-update timestamps. For manually configured unicast targets see list_rip_static_neighbors; for interface participation config see list_rip_interface_templates. For BGP peers use list_bgp_sessions; for static routes use list_routes. Returns peer addresses, uptime, and last-update timing. Requires RouterOS v7 with the routing package.

No tool-specific parameters.
