---
title: "IPv6 Routes"
description: "Static IPv6 routes, incl. default and blackhole routes (`/ipv6 route`)."
---

## Tools

- [Add IPv6 Static Route](#add_ipv6_route)
- [Add IPv6 Default Route](#add_ipv6_default_route)
- [List IPv6 Routes](#list_ipv6_routes)
- [Get IPv6 Route Details](#get_ipv6_route)
- [Remove IPv6 Static Route](#remove_ipv6_route)
- [Enable IPv6 Route](#enable_ipv6_route)
- [Disable IPv6 Route](#disable_ipv6_route)
- [Edit an IPv6 static route](#update_ipv6_route)

## add_ipv6_route

**Add IPv6 Static Route** · Risk: **write**

Adds an IPv6 static route (`/ipv6 route add`) to the routing table — use to configure next-hop forwarding, black-hole drops, or VRF-targeted routes for IPv6 prefixes. For the IPv4 equivalent use add_route. To set the gateway-of-last-resort (::/0) use add_ipv6_default_route instead. Use copy_from to inherit a static route, including its enabled state. Supply disabled=true to stage a copy. Returns the created route's full detail including its `.id`.

Notes:
dst_address: destination prefix, e.g. '2001:db8:1::/64'.
type: 'unicast' (default) routes via gateway; 'blackhole' discards
traffic (no gateway needed). RouterOS v7 has no 'unreachable'/'prohibit'.
routing_table: target a named routing table/FIB.

| Parameter             | Required | Definition                                                                                                                                                                                                                                        |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`           | No       | Stable .id of a static route in the same address family. Omitted settings, including disabled and blackhole, are inherited. To copy a blackhole as unicast, specify type=unicast and a gateway. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `dst_address`         | Yes      | Destination prefix, e.g. '2001:db8:1::/64' `{"type":"string","minLength":1}`                                                                                                                                                                      |
| `gateway`             | No       | Next-hop IPv6 address or interface (required for unicast) `{"type":"string"}`                                                                                                                                                                     |
| `type`                | No       | `{"type":"string","enum":["unicast","blackhole"]}`                                                                                                                                                                                                |
| `distance`            | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                    |
| `scope`               | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                    |
| `target_scope`        | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                    |
| `routing_table`       | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `pref_src`            | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `check_gateway`       | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                                                                            |
| `vrf_interface`       | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `route_tag`           | No       | Route tag for matching in routing filters `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                                             |
| `suppress_hw_offload` | No       | Disable hardware offloading for this route `{"type":"boolean"}`                                                                                                                                                                                   |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                               |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                              |

## add_ipv6_default_route

**Add IPv6 Default Route** · Risk: **write**

Adds an IPv6 default route (::/0) (`/ipv6 route add`) via the specified gateway — shortcut for setting the gateway-of-last-resort for all IPv6 traffic with no more-specific match. For a non-default prefix use add_ipv6_route. For the IPv4 default route use add_default_route. Returns the created route's full detail including its `.id`.

| Parameter       | Required | Definition                                             |
| --------------- | -------- | ------------------------------------------------------ |
| `gateway`       | Yes      | Next-hop IPv6 address or interface `{"type":"string"}` |
| `distance`      | No       | `{"type":"integer","minimum":1,"maximum":255}`         |
| `check_gateway` | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}` |
| `routing_table` | No       | `{"type":"string"}`                                    |
| `comment`       | No       | `{"type":"string"}`                                    |
| `disabled`      | No       | `{"default":false,"type":"boolean"}`                   |

## list_ipv6_routes

**List IPv6 Routes** · Risk: **read**

Lists IPv6 routes (`/ipv6 route print`) from the routing table — use to inspect static and dynamic IPv6 routes and obtain `.id` values for get/remove/enable/disable operations. For IPv4 routes use list_routes. For policy routing rules use list_routing_rules. Accepts optional filters: dst_filter (destination pattern), exact_dst, exact_gateway, gateway_filter, routing_table_filter, distance_filter, active_only, disabled_only, dynamic_only, static_only. Returns a formatted route table or a not-found message.

| Parameter              | Required | Definition                                                                                                                                                      |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`           | No       | Native layout. Omit detail and terse flags. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list","stats"]}` |
| `exact_dst`            | No       | Exact destination prefix. Omit dst_filter. `{"type":"string","minLength":1}`                                                                                    |
| `exact_gateway`        | No       | Exact next hop or interface. Omit gateway_filter. `{"type":"string","minLength":1}`                                                                             |
| `distance_filter`      | No       | Exact route distance, including 0 for connected routes. `{"type":"integer","minimum":0,"maximum":255}`                                                          |
| `terse`                | No       | Return redacted native terse layout for the first 100 matches, capped at 16 KiB. `{"type":"boolean"}`                                                           |
| `detail`               | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `show_ids`             | No       | Include stable RouterOS IDs for changes and copy_from. `{"default":false,"type":"boolean"}`                                                                     |
| `static_only`          | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `dst_filter`           | No       | `{"type":"string"}`                                                                                                                                             |
| `gateway_filter`       | No       | `{"type":"string"}`                                                                                                                                             |
| `routing_table_filter` | No       | `{"type":"string"}`                                                                                                                                             |
| `active_only`          | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `disabled_only`        | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |
| `dynamic_only`         | No       | `{"default":false,"type":"boolean"}`                                                                                                                            |

## get_ipv6_route

**Get IPv6 Route Details** · Risk: **read**

Read /ipv6 route detail by stable .id from list_ipv6_routes or by destination prefix. A prefix can match multiple routes. For IPv4 use get_route.

| Parameter  | Required | Definition                                                             |
| ---------- | -------- | ---------------------------------------------------------------------- |
| `route_id` | Yes      | RouterOS .id (e.g. '*1') or the destination prefix `{"type":"string"}` |

## remove_ipv6_route

**Remove IPv6 Static Route** · Risk: **destructive**

Permanently removes an IPv6 static route (`/ipv6 route remove`) by its RouterOS `.id`. For the IPv4 equivalent use remove_route. Obtain the `.id` (e.g. '*5') from list_ipv6_routes; use it instead of a destination prefix to avoid ambiguity when multiple routes share the same dst-address. Verifies the route exists before removal and returns an error if not found. Dynamic routes injected by routing protocols cannot be removed this way.

| Parameter  | Required | Definition                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------- |
| `route_id` | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## enable_ipv6_route

**Enable IPv6 Route** · Risk: **write-idempotent**

Enables a disabled IPv6 route (`/ipv6 route set disabled=no`) by its RouterOS `.id` — makes the route active and eligible for forwarding decisions again without recreating it. To suppress it without deleting it use disable_ipv6_route. Obtain the `.id` from list_ipv6_routes. Returns a confirmation string.

| Parameter  | Required | Definition                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------- |
| `route_id` | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## disable_ipv6_route

**Disable IPv6 Route** · Risk: **write-idempotent**

Disables an active IPv6 route (`/ipv6 route set disabled=yes`) by its RouterOS `.id` — suppresses the route from the forwarding table without deleting it, preserving its config for later re-activation. To re-activate it use enable_ipv6_route. To permanently delete it use remove_ipv6_route. Obtain the `.id` from list_ipv6_routes. Returns a confirmation string.

| Parameter  | Required | Definition                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------- |
| `route_id` | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## update_ipv6_route

**Edit an IPv6 static route** · Risk: **dangerous**

Update the destination, next hop, routing table, distance and flags on one IPv6 route. Verify management reachability before editing. Confirm a fresh stable .id. Only supplied properties change. Type blackhole drops matching traffic. Use unicast to restore next-hop routing. Clear explicit route properties or the comment with unset.

| Parameter             | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `confirm`             | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `unset`               | No       | `{"maxItems":7,"type":"array","items":{"type":"string","enum":["comment","check-gateway","distance","pref-src","scope","target-scope","vrf-interface"]}}`                                                                                                                                                                                                                                                                                                                                    |
| `type`                | No       | `{"type":"string","enum":["unicast","blackhole"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `suppress_hw_offload` | No       | Exclude this static route from hardware offloading on supported switches. `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                               |
| `dst_address`         | No       | `{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}` |
| `gateway`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `routing_table`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pref_src`            | No       | `{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}`                                        |
| `distance`            | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `scope`               | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `target_scope`        | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `check_gateway`       | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `vrf_interface`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `reason`              | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                            |
