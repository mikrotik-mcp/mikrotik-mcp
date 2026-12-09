---
title: "IP Settings"
description: "Global IPv4 kernel settings: FastPath/FastTrack status and counters, forwarding, RP filter, TCP timestamps/syncookies (`/ip settings`)."
---

## Tools

- [Get IPv4 Global Settings](#get_ip_settings)
- [Update IPv4 Global Settings](#update_ip_settings)
- [Get Firewall Connection Tracking Settings](#get_connection_tracking_settings)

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

| Parameter                    | Required | Definition                                                                                                                |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ip_forward`                 | No       | Enable IPv4 packet forwarding (router mode). `{"type":"boolean"}`                                                         |
| `send_redirects`             | No       | Allow sending ICMP redirect messages. `{"type":"boolean"}`                                                                |
| `accept_source_route`        | No       | Accept IPv4 packets with source-routing options. `{"type":"boolean"}`                                                     |
| `accept_redirects`           | No       | Accept ICMP redirect messages. `{"type":"boolean"}`                                                                       |
| `secure_redirects`           | No       | Accept ICMP redirects only from gateways in the default gateway list. `{"type":"boolean"}`                                |
| `rp_filter`                  | No       | Reverse-path filtering mode: no, loose, or strict. `{"type":"string","enum":["no","loose","strict"]}`                     |
| `ipv4_multipath_hash_policy` | No       | ECMP multipath hash policy: l3, l4, or l3-inner. `{"type":"string","enum":["l3","l4","l3-inner"]}`                        |
| `tcp_syncookies`             | No       | Enable TCP SYN cookies to mitigate SYN flood attacks. `{"type":"boolean"}`                                                |
| `tcp_timestamps`             | No       | TCP timestamps mode: random-offset, raw-ts, or disabled. `{"type":"string","enum":["random-offset","raw-ts","disabled"]}` |
| `max_neighbor_entries`       | No       | Hard ceiling on the IPv4 ARP/neighbor table. `{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991}`  |
| `arp_timeout`                | No       | ARP entry timeout, e.g. '30s' or '1m'. `{"type":"string"}`                                                                |
| `icmp_rate_limit`            | No       | ICMP error rate limit. `{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991}`                        |
| `icmp_rate_mask`             | No       | Bitmask of ICMP types subject to rate limit. `{"type":"string"}`                                                          |
| `route_cache`                | No       | Enable route cache (RouterOS v6 / legacy). `{"type":"boolean"}`                                                           |
| `allow_fast_path`            | No       | Allow IPv4 FastPath processing. `{"type":"boolean"}`                                                                      |
| `loose_tcp_tracking`         | No       | Use loose TCP connection tracking state checks. `{"type":"boolean"}`                                                      |

## get_connection_tracking_settings

**Get Firewall Connection Tracking Settings** · Risk: **read**

Read IPv4 firewall connection-tracking configuration and live counters (`/ip firewall connection tracking print`) — enabled state, `loose-tcp-tracking`, `max-entries`, `total-entries`, TCP/UDP/ICMP timeouts, and FastPath/FastTrack compatibility. Use before modifying connection-tracking parameters or diagnosing conntrack table pressure.

No tool-specific parameters.
