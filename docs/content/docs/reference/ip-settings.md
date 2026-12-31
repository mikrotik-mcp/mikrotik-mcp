---
title: "IP Settings"
description: "Global IPv4 kernel settings: FastPath/FastTrack status and counters, forwarding, RP filter, TCP timestamps/syncookies (`/ip settings`)."
---

## Tools

- [Sample IPv4 or IPv6 flow counters by connection mark](#sample_connection_counters)
- [Get IPv4 Global Settings](#get_ip_settings)
- [Update IPv4 Global Settings](#update_ip_settings)
- [Get Firewall Connection Tracking Settings](#get_connection_tracking_settings)
- [Update Firewall Connection Tracking Settings](#update_connection_tracking_settings)
- [List Active Firewall Connections](#list_firewall_connections)
- [List IPv6 Firewall Connections](#list_ipv6_firewall_connections)
- [Remove a Tracked Firewall Connection](#remove_firewall_connections)

## sample_connection_counters

**Sample IPv4 or IPv6 flow counters by connection mark** · Risk: **read**

Compare two bounded snapshots for one client, destination, protocol and destination port. Group original/reply byte and packet deltas by connection mark (a link label only if configured that way). No WAN is inferred for unmarked flows. Look up only the client's ARP or IPv6 neighbor interface. No payloads, MACs or other clients. Requires split address/port fields and RouterOS JSON support.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client`          | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `destination`     | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `protocol`        | Yes      | `{"type":"string","enum":["tcp","udp"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `dst_port`        | Yes      | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src_port`        | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `connection_mark` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `interval_ms`     | No       | `{"default":1000,"type":"integer","minimum":250,"maximum":5000}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## get_ip_settings

**Get IPv4 Global Settings** · Risk: **read**

Read IPv4 global settings (`/ip settings print`) — IP forwarding, FastPath and FastTrack active status and packet/byte counters, RP filter, TCP syncookies/timestamps, redirect acceptance, ECMP multipath hash policy, and ARP/neighbor cache ceilings.

Use this to check whether FastPath or FastTrack is active or to inspect kernel IPv4 tuning before calling update_ip_settings. For IPv6 global settings use get_ipv6_settings.

Returns the full `/ip settings print` output as a text block.

No tool-specific parameters.

## update_ip_settings

**Update IPv4 Global Settings** · Risk: **write-idempotent**

Update IPv4 global settings (`/ip settings set`) — modify device-wide IPv4 kernel controls such as FastPath (`allow_fast_path`), `rp_filter`, `tcp_syncookies`, `tcp_timestamps`, `ip_forward`, ICMP redirect acceptance, ECMP hash policy, and neighbor table limits.

Read the current values first with get_ip_settings. For IPv6 global settings use update_ipv6_settings.

Returns the updated `/ip settings print` output on success.

| Parameter                                   | Required | Definition                                                                                                                           |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `icmp_errors_use_inbound_interface_address` | No       | `{"type":"boolean"}`                                                                                                                 |
| `ipv4_fragment_time`                        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                |
| `ipv4_high_fragment_thresh`                 | No       | IPv4 fragment memory threshold in bytes, strictly above 256 KiB. `{"type":"integer","minimum":262145,"maximum":4294967295}`          |
| `ip_forward`                                | No       | Enable IPv4 packet forwarding (router mode). `{"type":"boolean"}`                                                                    |
| `send_redirects`                            | No       | Allow sending ICMP redirect messages. `{"type":"boolean"}`                                                                           |
| `accept_source_route`                       | No       | Accept IPv4 packets with source-routing options. `{"type":"boolean"}`                                                                |
| `accept_redirects`                          | No       | Accept ICMP redirect messages. `{"type":"boolean"}`                                                                                  |
| `secure_redirects`                          | No       | Accept ICMP redirects only from gateways in the default gateway list. `{"type":"boolean"}`                                           |
| `rp_filter`                                 | No       | Reverse-path filtering mode: no, loose, or strict. `{"type":"string","enum":["no","loose","strict"]}`                                |
| `ipv4_multipath_hash_policy`                | No       | ECMP multipath hash policy: l3, l4, or l3-inner. `{"type":"string","enum":["l3","l4","l3-inner"]}`                                   |
| `tcp_syncookies`                            | No       | Enable TCP SYN cookies to mitigate SYN flood attacks. `{"type":"boolean"}`                                                           |
| `tcp_timestamps`                            | No       | TCP timestamps mode: random-offset, enabled, or disabled. `{"type":"string","enum":["random-offset","enabled","disabled"]}`          |
| `max_neighbor_entries`                      | No       | IPv4 ARP table limit. RouterOS 7.25+ accepts up to 2147483647. `{"type":"integer","minimum":1024,"maximum":4294967295}`              |
| `arp_timeout`                               | No       | ARP entry timeout, e.g. '30s' or '1m'. `{"type":"string"}`                                                                           |
| `icmp_rate_limit`                           | No       | Minimum interval between ICMP errors in milliseconds. Zero disables the limit. `{"type":"integer","minimum":0,"maximum":4294967295}` |
| `icmp_rate_mask`                            | No       | Bitmask of ICMP types subject to rate limit. `{"type":"string"}`                                                                     |
| `route_cache`                               | No       | Enable route cache (RouterOS v6 / legacy). `{"type":"boolean"}`                                                                      |
| `allow_fast_path`                           | No       | Allow IPv4 FastPath processing. `{"type":"boolean"}`                                                                                 |
| `loose_tcp_tracking`                        | No       | Use update_connection_tracking_settings for this field. `{"type":"boolean"}`                                                         |

## get_connection_tracking_settings

**Get Firewall Connection Tracking Settings** · Risk: **read**

Read IPv4 firewall connection-tracking configuration and live counters (`/ip firewall connection tracking print`) — enabled state, `loose-tcp-tracking`, `max-entries`, `total-entries`, TCP/UDP/ICMP timeouts, and FastPath/FastTrack compatibility. Use before modifying connection-tracking parameters or diagnosing conntrack table pressure.

No tool-specific parameters.

## update_connection_tracking_settings

**Update Firewall Connection Tracking Settings** · Risk: **write-idempotent**

Modify IPv4 firewall connection-tracking settings (`/ip firewall connection tracking set`) — enable/disable/auto mode, `loose_tcp_tracking`, `liberal_tcp_tracking`, and TCP/UDP/ICMP/generic timeouts. Read current settings first with get_connection_tracking_settings.

| Parameter                  | Required | Definition                                                                                                             |
| -------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `enabled`                  | No       | Connection tracking mode `{"type":"string","enum":["auto","yes","no"]}`                                                |
| `loose_tcp_tracking`       | No       | Allow TCP connections without SYN `{"type":"boolean"}`                                                                 |
| `max_entries`              | No       | Read-only. Query get_connection_tracking_settings instead. `{"type":"integer","minimum":1,"maximum":9007199254740991}` |
| `liberal_tcp_tracking`     | No       | `{"type":"boolean"}`                                                                                                   |
| `tcp_close_wait_timeout`   | No       | `{"type":"string","minLength":1}`                                                                                      |
| `tcp_last_ack_timeout`     | No       | `{"type":"string","minLength":1}`                                                                                      |
| `tcp_max_retrans_timeout`  | No       | `{"type":"string","minLength":1}`                                                                                      |
| `tcp_unacked_timeout`      | No       | `{"type":"string","minLength":1}`                                                                                      |
| `tcp_established_timeout`  | No       | e.g. '1d' or '1h' `{"type":"string"}`                                                                                  |
| `tcp_syn_sent_timeout`     | No       | e.g. '5s' `{"type":"string"}`                                                                                          |
| `tcp_syn_received_timeout` | No       | e.g. '5s' `{"type":"string"}`                                                                                          |
| `tcp_fin_wait_timeout`     | No       | e.g. '10s' `{"type":"string"}`                                                                                         |
| `tcp_time_wait_timeout`    | No       | e.g. '10s' `{"type":"string"}`                                                                                         |
| `tcp_close_timeout`        | No       | e.g. '10s' `{"type":"string"}`                                                                                         |
| `udp_timeout`              | No       | e.g. '10s' `{"type":"string"}`                                                                                         |
| `udp_stream_timeout`       | No       | e.g. '3m' `{"type":"string"}`                                                                                          |
| `icmp_timeout`             | No       | e.g. '10s' `{"type":"string"}`                                                                                         |
| `generic_timeout`          | No       | e.g. '10m' `{"type":"string"}`                                                                                         |

## list_firewall_connections

**List Active Firewall Connections** · Risk: **read**

Inspect live IPv4 tracked connections (`/ip firewall connection print`) — see active src/dst addresses, protocol, connection-mark, fasttrack flag, and bytes/packets, or get a fast `count_only` total. Use detail, show_ids, tcp_state, assured and reply filters for targeted inspection. Always filter (by protocol, src/dst address, connection_mark, or fasttrack_only) or set `count_only=true` on busy routers.

| Parameter                  | Required | Definition                                                                                              |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `protocol_filter`          | No       | Exact protocol, e.g. 'tcp', 'udp', 'icmp' `{"type":"string"}`                                           |
| `src_address_filter`       | No       | Partial src-address match `{"type":"string"}`                                                           |
| `dst_address_filter`       | No       | Partial dst-address match `{"type":"string"}`                                                           |
| `src_port_filter`          | No       | Exact source port `{"type":"integer","minimum":1,"maximum":65535}`                                      |
| `dst_port_filter`          | No       | Exact destination port, e.g. 1194 or 443 `{"type":"integer","minimum":1,"maximum":65535}`               |
| `connection_mark_filter`   | No       | Exact connection-mark match `{"type":"string"}`                                                         |
| `fasttrack_only`           | No       | Show only fasttracked connections `{"default":false,"type":"boolean"}`                                  |
| `count_only`               | No       | Return only the matching connection count `{"default":false,"type":"boolean"}`                          |
| `limit`                    | No       | Max lines to return (ignored if count_only) `{"default":50,"type":"integer","minimum":1,"maximum":200}` |
| `show_ids`                 | No       | Show stable .id values for connection management `{"default":false,"type":"boolean"}`                   |
| `detail`                   | No       | Include all connection fields `{"default":false,"type":"boolean"}`                                      |
| `tcp_state`                | No       | Exact TCP state such as established `{"type":"string","minLength":1}`                                   |
| `reply_src_address_filter` | No       | Reply source address pattern `{"type":"string"}`                                                        |
| `reply_dst_address_filter` | No       | Reply destination address pattern `{"type":"string"}`                                                   |
| `seen_reply`               | No       | `{"type":"boolean"}`                                                                                    |
| `assured`                  | No       | `{"type":"boolean"}`                                                                                    |

## list_ipv6_firewall_connections

**List IPv6 Firewall Connections** · Risk: **read**

Read /ipv6 firewall connection print with exact protocol, ports, TCP state, marks and reply filters. Use count_only to count matching sessions and show_ids for stable IDs. Regex address filters apply to IPv6 address strings.

| Parameter                  | Required | Definition                                                                                              |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `protocol_filter`          | No       | Exact protocol, e.g. 'tcp', 'udp', 'icmp' `{"type":"string"}`                                           |
| `src_address_filter`       | No       | Partial src-address match `{"type":"string"}`                                                           |
| `dst_address_filter`       | No       | Partial dst-address match `{"type":"string"}`                                                           |
| `src_port_filter`          | No       | Exact source port `{"type":"integer","minimum":1,"maximum":65535}`                                      |
| `dst_port_filter`          | No       | Exact destination port, e.g. 1194 or 443 `{"type":"integer","minimum":1,"maximum":65535}`               |
| `connection_mark_filter`   | No       | Exact connection-mark match `{"type":"string"}`                                                         |
| `fasttrack_only`           | No       | Show only fasttracked connections `{"default":false,"type":"boolean"}`                                  |
| `count_only`               | No       | Return only the matching connection count `{"default":false,"type":"boolean"}`                          |
| `limit`                    | No       | Max lines to return (ignored if count_only) `{"default":50,"type":"integer","minimum":1,"maximum":200}` |
| `show_ids`                 | No       | Show stable .id values for connection management `{"default":false,"type":"boolean"}`                   |
| `detail`                   | No       | Include all connection fields `{"default":false,"type":"boolean"}`                                      |
| `tcp_state`                | No       | Exact TCP state such as established `{"type":"string","minLength":1}`                                   |
| `reply_src_address_filter` | No       | Reply source address pattern `{"type":"string"}`                                                        |
| `reply_dst_address_filter` | No       | Reply destination address pattern `{"type":"string"}`                                                   |
| `seen_reply`               | No       | `{"type":"boolean"}`                                                                                    |
| `assured`                  | No       | `{"type":"boolean"}`                                                                                    |

## remove_firewall_connections

**Remove a Tracked Firewall Connection** · Risk: **destructive**

Remove exactly one live IPv4 or IPv6 connection tracking entry by stable .id. Obtain a fresh ID via list_firewall_connections or list_ipv6_firewall_connections with show_ids=true. May interrupt traffic, including management sessions. No bulk deletion.

| Parameter       | Required | Definition                                                     |
| --------------- | -------- | -------------------------------------------------------------- |
| `family`        | Yes      | `{"type":"string","enum":["ipv4","ipv6"]}`                     |
| `connection_id` | Yes      | `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `confirm`       | Yes      | Explicitly confirm ending this connection `{"type":"boolean"}` |
