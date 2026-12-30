---
title: "Routing — Static"
description: "Static routes, routing table, route checks and cache (`/ip route`)."
---

## Tools

- [Change One Static Route from the Combined Routing Table](#change_static_route)
- [Add IPv4 Static Route](#add_route)
- [List IPv4 Routes](#list_routes)
- [Get IPv4 Route Detail](#get_route)
- [Update IPv4 Route](#update_route)
- [Remove IPv4 Route](#remove_route)
- [Enable IPv4 Route](#enable_route)
- [Disable IPv4 Route](#disable_route)
- [Get IPv4 Routing Table by Name](#get_routing_table)
- [Check IPv4 Route Path](#check_route_path)
- [Get IPv4 Route Cache / Forwarding Table](#get_route_cache)
- [Flush IPv4 Route Cache](#flush_route_cache)
- [Add IPv4 Default Route](#add_default_route)
- [Add IPv4 Blackhole Route](#add_blackhole_route)
- [Get IPv4 Route Statistics](#get_route_statistics)
- [Check IPv4 forwarding](#check_ip_route)

## change_static_route

**Change One Static Route from the Combined Routing Table** · Risk: **dangerous**

Use a fresh .id and dst-address from read_routeros_table on /routing/route. Changes only static IPv4 and IPv6 routes through /ip route or /ipv6 route. Confirm the routing table and management path before changing reachability. Omit confirm_target to preview locally. Set accepts comment, disabled and unset. Use unset to clear explicit route properties.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`         | Yes      | `{"type":"string","enum":["set","enable","disable"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `route_id`       | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dst_address`    | Yes      | Exact destination from the listing. A bare host address means /32 or /128. `{"anyOf":[{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"},{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `comment`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `disabled`       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `unset`          | No       | `{"minItems":1,"maxItems":6,"type":"array","items":{"type":"string","enum":["check-gateway","distance","pref-src","scope","target-scope","vrf-interface"]}}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `confirm_target` | No       | Repeat the exact device, destination and operation from the preview. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## add_route

**Add IPv4 Static Route** · Risk: **write**

Adds an IPv4 static route (`/ip route add`) to the routing table — use this to define any non-default unicast next-hop (host, subnet, or summarized prefix). For the 0.0.0.0/0 default gateway use add_default_route; for null/drop routes use add_blackhole_route; for IPv6 use add_ipv6_route. `distance` sets priority (1–255, lower wins); `routing_table` assigns the route to a policy-routing table (must already exist — see add_routing_table); `check_gateway` ("ping" or "arp") enables active gateway monitoring. Use copy_from to inherit a static route, including its enabled state. Supply disabled=true to stage a copy. Returns the created route's detail including its `.id`.

| Parameter             | Required | Definition                                                                                                                                                                                                                                        |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`           | No       | Stable .id of a static route in the same address family. Omitted settings, including disabled and blackhole, are inherited. To copy a blackhole as unicast, specify type=unicast and a gateway. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `dst_address`         | Yes      | CIDR e.g. "0.0.0.0/0", "192.168.1.0/24" `{"type":"string","minLength":1}`                                                                                                                                                                         |
| `gateway`             | No       | Next hop. Omit for blackhole or to inherit a static route gateway. `{"type":"string","minLength":1}`                                                                                                                                              |
| `distance`            | No       | 1-255 (lower = higher priority) `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                    |
| `scope`               | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                    |
| `target_scope`        | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                    |
| `routing_table`       | No       | Policy-routing table name, e.g. "main" or a custom table (RouterOS v7) `{"type":"string"}`                                                                                                                                                        |
| `routing_mark`        | No       | Deprecated alias for routing_table (RouterOS v6 name) `{"type":"string"}`                                                                                                                                                                         |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                              |
| `vrf_interface`       | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `pref_src`            | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `check_gateway`       | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                                                                            |
| `suppress_hw_offload` | No       | Exclude route from hardware (HW) offloading `{"type":"boolean"}`                                                                                                                                                                                  |
| `type`                | No       | "unicast" (default) or "blackhole" (drop silently). RouterOS v7 has no "unreachable"/"prohibit" route types. `{"type":"string","enum":["unicast","blackhole"]}`                                                                                   |

## list_routes

**List IPv4 Routes** · Risk: **read**

Lists IPv4 routes from `/ip route` with optional filters — the primary tool for inspecting what routes the router knows. `dst_filter` and `gateway_filter` match patterns. Use exact_dst and exact_gateway for equality. `routing_table_filter` and `distance_filter` do exact matching; `active_only`/`disabled_only`/`dynamic_only`/`static_only` are boolean flags. For a table-scoped view of active routes use get_routing_table; for counts and summary stats use get_route_statistics; for IPv6 use list_ipv6_routes. Returns all matching route entries.

| Parameter              | Required | Definition                                                                                                                                                      |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`           | No       | Native layout. Omit detail and terse flags. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list","stats"]}` |
| `exact_dst`            | No       | Exact destination prefix. Omit dst_filter. `{"type":"string","minLength":1}`                                                                                    |
| `exact_gateway`        | No       | Exact next hop or interface. Omit gateway_filter. `{"type":"string","minLength":1}`                                                                             |
| `distance_filter`      | No       | Exact route distance, including 0 for connected routes. `{"type":"integer","minimum":0,"maximum":255}`                                                          |
| `terse`                | No       | Return redacted native terse layout for the first 100 matches, capped at 16 KiB. `{"type":"boolean"}`                                                           |
| `detail`               | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `show_ids`             | No       | Include stable RouterOS IDs for changes and copy_from. `{"default":false,"type":"boolean"}`                                                                     |
| `dst_filter`           | No       | `{"type":"string"}`                                                                                                                                             |
| `gateway_filter`       | No       | `{"type":"string"}`                                                                                                                                             |
| `routing_table_filter` | No       | Exact table name on v7 or routing mark on v6. Use main for unmarked v6 routes. `{"type":"string"}`                                                              |
| `routing_mark_filter`  | No       | Deprecated alias for routing_table_filter `{"type":"string"}`                                                                                                   |
| `active_only`          | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `disabled_only`        | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `dynamic_only`         | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `static_only`          | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |

## get_route

**Get IPv4 Route Detail** · Risk: **read**

Fetches full detail for a single IPv4 route (`/ip route print detail where .id=…`) — use this after list_routes to inspect one entry's flags, nexthop, distance, scope, and all attributes. `route_id` is the `*N` or `N` `.id` value from list_routes. For listing multiple routes use list_routes; for a table-scoped view use get_routing_table. Returns the complete detail block for that route, or a not-found message.

| Parameter  | Required | Definition                                                 |
| ---------- | -------- | ---------------------------------------------------------- |
| `route_id` | Yes      | "*N" or "N" from list output e.g. "*3" `{"type":"string"}` |

## update_route

**Update IPv4 Route** · Risk: **write-idempotent**

Modifies an existing IPv4 static route (`/ip route set`) — change its gateway, dst-address, distance, scope, routing-table, VRF interface, preferred-source, or gateway check method. `route_id` is the `*N` `.id` from list_routes. Pass an empty string ("") for `routing_table`, `vrf_interface`, or `pref_src` to clear those fields. For toggling active state without editing attributes use enable_route / disable_route. Returns the updated route detail.

| Parameter             | Required | Definition                                                                                                                                                                                                                                                   |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unset`               | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `route_id`            | Yes      | "*N" or "N" from list output e.g. "*3" `{"type":"string"}`                                                                                                                                                                                                   |
| `dst_address`         | No       | CIDR e.g. "192.168.1.0/24" `{"type":"string"}`                                                                                                                                                                                                               |
| `gateway`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `distance`            | No       | 1-255 `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                         |
| `scope`               | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                               |
| `target_scope`        | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                               |
| `routing_table`       | No       | Policy-routing table name (RouterOS v7). Use "" to return to main. `{"type":"string"}`                                                                                                                                                                       |
| `routing_mark`        | No       | Deprecated alias for routing_table (RouterOS v6 name) `{"type":"string"}`                                                                                                                                                                                    |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `vrf_interface`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pref_src`            | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `check_gateway`       | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                                                                                       |
| `suppress_hw_offload` | No       | Exclude route from hardware (HW) offloading `{"type":"boolean"}`                                                                                                                                                                                             |
| `type`                | No       | "blackhole" makes the route drop traffic; "unicast" turns a blackhole route back into a normal next-hop route. `{"type":"string","enum":["unicast","blackhole"]}`                                                                                            |

## remove_route

**Remove IPv4 Route** · Risk: **destructive**

Permanently deletes an IPv4 route (`/ip route remove`) — verifies the entry exists first (count-only check) then removes it. `route_id` is the `*N` `.id` from list_routes. To temporarily take a route out of service without deleting it use disable_route instead. Confirms deletion or reports not-found.

| Parameter  | Required | Definition                                                 |
| ---------- | -------- | ---------------------------------------------------------- |
| `route_id` | Yes      | "*N" or "N" from list output e.g. "*3" `{"type":"string"}` |

## enable_route

**Enable IPv4 Route** · Risk: **write-idempotent**

Activates a disabled IPv4 route (`/ip route set disabled=no`) — makes it eligible for route selection without altering any other attributes. `route_id` is the `*N` `.id` from list_routes. To deactivate a route use disable_route; to remove it permanently use remove_route. Returns the updated route detail.

| Parameter  | Required | Definition                                                 |
| ---------- | -------- | ---------------------------------------------------------- |
| `route_id` | Yes      | "*N" or "N" from list output e.g. "*3" `{"type":"string"}` |

## disable_route

**Disable IPv4 Route** · Risk: **write-idempotent**

Deactivates an IPv4 route (`/ip route set disabled=yes`) — removes it from route selection without deleting it so it can be re-enabled later. `route_id` is the `*N` `.id` from list_routes. To re-activate use enable_route; to permanently delete use remove_route. Returns the updated route detail.

| Parameter  | Required | Definition                                                 |
| ---------- | -------- | ---------------------------------------------------------- |
| `route_id` | Yes      | "*N" or "N" from list output e.g. "*3" `{"type":"string"}` |

## get_routing_table

**Get IPv4 Routing Table by Name** · Risk: **read**

Reads IPv4 route entries from one routing table, including an explicit main filter on RouterOS v7. Designed for policy-routing setups with multiple tables (e.g. "main", "ISP1", "ISP2"). Filters by `table_name` (default "main"), optional `protocol_filter`, and `active_only` (default true, showing only routes currently used for forwarding). For an unfiltered list across all tables use list_routes; for total/active/static counts use get_route_statistics. Returns matching route entries from the specified table.

| Parameter         | Required | Definition                                                                                                                                                                                                           |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table_name`      | No       | `{"default":"main","type":"string","minLength":1}`                                                                                                                                                                   |
| `protocol_filter` | No       | Match the route source flag. connected and isis are aliases for connect and is-is. `{"type":"string","enum":["static","connect","connected","rip","bgp","ospf","is-is","isis","dhcp","vpn","modem","bgp-mpls-vpn"]}` |
| `active_only`     | No       | `{"default":true,"type":"boolean"}`                                                                                                                                                                                  |

## check_route_path

**Check IPv4 Route Path** · Risk: **read**

Lists active routes covering an IPv4 destination in one table (default main), without sending traffic. Uses a bounded active-route query with routing-mark on v6 and routing-table on v7. For listing all known routes use list_routes; for a named-table view use get_routing_table. More than one prefix may match. Review the most specific prefix and any equal-cost paths.

| Parameter       | Required | Definition                                                                                                                                                                   |
| --------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `destination`   | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}` |
| `routing_table` | No       | Policy-routing table name (v7) or routing-mark (v6), e.g. "VPN" `{"type":"string","minLength":1}`                                                                            |

## get_route_cache

**Get IPv4 Route Cache / Forwarding Table** · Risk: **read**

Shows the IPv4 route cache or active forwarding table — version-aware: on RouterOS v6 reads the real per-flow route cache (`/ip route cache print`); on v7+ (where the cache was removed) returns active `/ip route` entries with active=yes (the FIB equivalent). Use this to inspect what the dataplane is actually forwarding. For all routes including inactive/disabled entries use list_routes. Returns cache entries (v6) or active forwarding-table entries (v7+).

No tool-specific parameters.

## flush_route_cache

**Flush IPv4 Route Cache** · Risk: **destructive**

Clears the IPv4 per-flow route cache (`/ip route cache flush`) — forces the dataplane to re-resolve nexthops from the routing table, useful after manual route changes that have not yet propagated to the cache. Version-aware: on RouterOS v7+ there is no separate cache (the FIB is rebuilt directly from `/ip route`), so this is a no-op and reports accordingly. To view the current cache before flushing use get_route_cache.

No tool-specific parameters.

## add_default_route

**Add IPv4 Default Route** · Risk: **write**

Adds an IPv4 default route (`/ip route add dst-address=0.0.0.0/0`) with gateway health monitoring — a convenience wrapper around add_route fixed to the 0.0.0.0/0 prefix. `check_gateway` defaults to "ping" (active gateway probing); set `distance` to control failover priority when multiple default routes exist. For any other prefix use add_route; for null/drop routes use add_blackhole_route; for IPv6 use add_ipv6_route. Returns the created route detail including its `.id`.

| Parameter       | Required | Definition                                                              |
| --------------- | -------- | ----------------------------------------------------------------------- |
| `gateway`       | Yes      | `{"type":"string"}`                                                     |
| `distance`      | No       | `{"default":1,"type":"integer","minimum":1,"maximum":255}`              |
| `comment`       | No       | `{"type":"string"}`                                                     |
| `check_gateway` | No       | `{"default":"ping","type":"string","enum":["none","arp","ping","bfd"]}` |

## add_blackhole_route

**Add IPv4 Blackhole Route** · Risk: **write**

Adds an IPv4 null/blackhole route (`/ip route add … blackhole`) — traffic to `dst_address` is silently dropped at the routing layer without generating an ICMP unreachable. Used for traffic engineering, bogon suppression, or null-routing abusive prefixes. For a normal next-hop route use add_route; for a default gateway use add_default_route. Returns the created route's `.id` on success.

| Parameter     | Required | Definition                                                       |
| ------------- | -------- | ---------------------------------------------------------------- |
| `dst_address` | Yes      | CIDR e.g. "10.0.0.0/8" `{"type":"string"}`                       |
| `distance`    | No       | 1-255 `{"default":1,"type":"integer","minimum":1,"maximum":255}` |
| `comment`     | No       | `{"type":"string"}`                                              |

## get_route_statistics

**Get IPv4 Route Statistics** · Risk: **read**

Returns a count summary of the IPv4 routing table (`/ip route print count-only`) broken down by total, active, dynamic, static, and disabled entries — a fast health-check without returning the full route list. For the actual route entries use list_routes; for a named-table view use get_routing_table. Returns a formatted ROUTE STATISTICS block with five counters.

No tool-specific parameters.

## check_ip_route

**Check IPv4 forwarding** · Risk: **read**

Ask /ip route check for the selected IPv4 next hop, optionally with a source. Defaults to one sample. A failed status can also mean a blackhole. Use check_route_path to inspect covering prefixes.

| Parameter               | Required | Definition                                                                                                                                                                          |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dst_ip`                | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`        |
| `src_ip`                | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`        |
| `once`                  | No       | Default one sample. Use false for a timed check (default 3s). `{"type":"boolean"}`                                                                                                  |
| `duration`              | No       | Integer seconds or RouterOS time from 20ms to 15s. At most 25 intervals. Omit once=true. `{"anyOf":[{"type":"integer","minimum":1,"maximum":15},{"type":"string","maxLength":32}]}` |
| `interval`              | No       | Sample every 20ms to 15s during a timed check. Default 1s. `{"type":"string","maxLength":32}`                                                                                       |
| `freeze_frame_interval` | No       | RouterOS 7 display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                     |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                        |
| `proplist`              | No       | Distinct route check columns. Include status to see failed lookups. `{"minItems":1,"maxItems":3,"type":"array","items":{"type":"string","enum":["status","interface","nexthop"]}}`  |
| `as_value`              | No       | Return a single JSON result even with duration. Omit for a text series. `{"type":"boolean"}`                                                                                        |
