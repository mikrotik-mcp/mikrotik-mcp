---
title: "Interfaces"
description: "Generic interface listing and enable/disable (`/interface`)."
---

## Tools

- [List All Network Interfaces](#list_interfaces)
- [Get Network Interface Details](#get_interface)
- [Get Network Interface Traffic & Drop Counters](#get_interface_stats)
- [Monitor Ethernet Link Status](#monitor_ethernet_interface)
- [Get Ethernet Hardware MAC & PHY Counters](#get_ethernet_stats)
- [Monitor Live Interface Traffic Rates](#monitor_interface_traffic)
- [List Interface Lists](#list_interface_lists)
- [List Interface List Members](#list_interface_list_members)
- [Check Interface, Peer and Route Disabled Flags](#get_disabled_flags)
- [Enable a Network Interface](#enable_interface)
- [Disable a Network Interface](#disable_interface)
- [Reset counters on one interface](#reset_interface_counters)
- [Edit an existing interface](#update_interface)

## list_interfaces

**List All Network Interfaces** · Risk: **read**

List all interfaces (`/interface print`) — the primary discovery tool for every interface name, type, and running state on the device (ethernet, bridge, WireGuard, PPPoE, VLAN, WiFi, SFP, LTE, loopback). Filter by `type_filter` (e.g. 'ether', 'bridge', 'wg'), `name_filter` (partial name match), `running_only`, or `disabled_only`. Use exact_name to avoid partial matches, detail for properties and show_ids for stable IDs. For a single interface's full property block use `get_interface`; to create type-specific interfaces use `create_vlan_interface`, `create_wireguard_interface`, or `create_wireless_interface`. Returns name, type, MAC, MTU, and running/disabled state for each matched interface.

| Parameter       | Required | Definition                                                                                                                                                                                                                                                       |
| --------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terse`         | No       | Return redacted native terse layout for the first 100 matches, capped at 16 KiB. `{"type":"boolean"}`                                                                                                                                                            |
| `type_filter`   | No       | RouterOS interface type, e.g. 'ether', 'bridge' `{"type":"string","enum":["ether","wg","bridge","vlan","pppoe-out","pppoe-server","ovpn-in","ovpn-out","gre-tunnel","ipip-tunnel","eoip-tunnel","veth","wifi","wireless","lte","loopback","sfp","sfp-sfpplus"]}` |
| `exact_name`    | No       | Exact interface name. Use instead of name_filter. `{"type":"string","minLength":1}`                                                                                                                                                                              |
| `detail`        | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                             |
| `show_ids`      | No       | Include RouterOS .id values `{"default":false,"type":"boolean"}`                                                                                                                                                                                                 |
| `name_filter`   | No       | Partial name match, e.g. 'ether' `{"type":"string"}`                                                                                                                                                                                                             |
| `running_only`  | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                             |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                             |

## get_interface

**Get Network Interface Details** · Risk: **read**

Get full detail for a single interface by exact name (`/interface print detail where name=<name>`). Use when you already know the interface name and need its complete property set (MAC, MTU, type, running state, tx/rx counters). To browse all interfaces or find a name first use `list_interfaces`. Returns the full RouterOS detail block for the interface, or a not-found message if the name does not exist.

| Parameter | Required | Definition                                                     |
| --------- | -------- | -------------------------------------------------------------- |
| `name`    | Yes      | Exact interface name, e.g. 'ether1', 'wg0' `{"type":"string"}` |

## get_interface_stats

**Get Network Interface Traffic & Drop Counters** · Risk: **read**

Read per-interface traffic, drop, queue-drop, error, and FastPath counters (`/interface print stats-detail` or `stats`). Use to diagnose packet loss, `tx-queue-drop` saturation, link errors, or whether FastPath (`fp-rx`/`fp-tx`) is active on Ethernet, WireGuard, GRE, or OpenVPN interfaces. Filter by exact `name`, partial `name_filter`, `type_filter`, or `running_only`.

| Parameter      | Required | Definition                                                                                                                                                                                                                                                                            |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | No       | Exact interface name, e.g. 'ether3' or 'gre-nl2' `{"type":"string"}`                                                                                                                                                                                                                  |
| `name_filter`  | No       | Partial interface name regex/substring match `{"type":"string"}`                                                                                                                                                                                                                      |
| `type_filter`  | No       | RouterOS interface type, e.g. 'ether', 'wg', 'gre-tunnel', 'ovpn-in' `{"type":"string","enum":["ether","wg","bridge","vlan","pppoe-out","pppoe-server","ovpn-in","ovpn-out","gre-tunnel","ipip-tunnel","eoip-tunnel","veth","wifi","wireless","lte","loopback","sfp","sfp-sfpplus"]}` |
| `running_only` | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                  |
| `detail`       | No       | When true, uses `stats-detail` (includes tx-queue-drop, fp-rx/tx, errors); when false, compact `stats` table. `{"default":true,"type":"boolean"}`                                                                                                                                     |

## monitor_ethernet_interface

**Monitor Ethernet Link Status** · Risk: **read**

Inspect live negotiated Ethernet link properties (`/interface ethernet monitor <name> once`) — link status, negotiated speed/rate (e.g. 1Gbps), full-duplex state, flow control, and advertised/link-partner capabilities. Bounded single snapshot (`once`).

| Parameter | Required | Definition                                                                   |
| --------- | -------- | ---------------------------------------------------------------------------- |
| `name`    | Yes      | Exact Ethernet interface name, e.g. 'ether1' or 'ether3' `{"type":"string"}` |

## get_ethernet_stats

**Get Ethernet Hardware MAC & PHY Counters** · Risk: **read**

Read Ethernet hardware NIC/switch-chip counters (`/interface ethernet print stats`) — rx/tx bytes, packets, FCS/CRC errors, alignment errors, pause frames, and drops. Filter by exact `name` or partial `name_filter`.

| Parameter     | Required | Definition                                                       |
| ------------- | -------- | ---------------------------------------------------------------- |
| `name`        | No       | Exact Ethernet interface name, e.g. 'ether3' `{"type":"string"}` |
| `name_filter` | No       | Partial interface name regex/substring match `{"type":"string"}` |

## monitor_interface_traffic

**Monitor Live Interface Traffic Rates** · Risk: **read**

Sample live rx/tx bits-per-second, packets-per-second, FastPath rx/tx rates, and drops-per-second for one or more interfaces (`/interface monitor-traffic <ifaces> once`). Bounded single snapshot (`once`) — never hangs the SSH channel.

| Parameter    | Required | Definition                                                                                                                                             |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `interfaces` | Yes      | One or more exact interface names, e.g. ['ether3', 'wg-gre-nl2'] `{"minItems":1,"maxItems":10,"type":"array","items":{"type":"string","minLength":1}}` |

## list_interface_lists

**List Interface Lists** · Risk: **read**

Lists named interface lists (`/interface list print`) such as WAN, LAN, MGMT-VPN, and custom firewall/routing groups. To see which interfaces belong to each list use `list_interface_list_members`.

| Parameter     | Required | Definition                                            |
| ------------- | -------- | ----------------------------------------------------- |
| `name_filter` | No       | Partial interface-list name match `{"type":"string"}` |

## list_interface_list_members

**List Interface List Members** · Risk: **read**

Lists interface-list membership entries (`/interface list member print`), including dynamic members (e.g. active OpenVPN/PPP interfaces added by a PPP profile). Filter by `list_filter`, `interface_filter`, or `dynamic_only`. Use show_ids for stable IDs. D marks dynamic rows.

| Parameter          | Required | Definition                                                                 |
| ------------------ | -------- | -------------------------------------------------------------------------- |
| `list_filter`      | No       | Exact or partial list name, e.g. 'WAN' or 'FIBER_OVPN' `{"type":"string"}` |
| `interface_filter` | No       | Partial interface name match `{"type":"string"}`                           |
| `dynamic_only`     | No       | Only show dynamic members `{"default":false,"type":"boolean"}`             |
| `show_ids`         | No       | `{"type":"boolean"}`                                                       |

## get_disabled_flags

**Check Interface, Peer and Route Disabled Flags** · Risk: **read**

Read only disabled flags for up to 16 exact RouterOS IDs in one request. Select fresh IDs from list_interfaces, list_wireguard_peers or list_routes. Missing and unavailable targets are distinct from enabled rows.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                   |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `targets` | Yes      | `{"minItems":1,"maxItems":16,"type":"array","items":{"type":"object","properties":{"menu":{"type":"string","enum":["/interface","/interface wireguard peers","/ip route"]},"id":{"type":"string","pattern":"^\\*[0-9a-fA-F]+$","description":"Stable .id from a fresh listing"}},"required":["menu","id"]}}` |

## enable_interface

**Enable a Network Interface** · Risk: **write-idempotent**

Enable a disabled interface (`/interface enable [find name=<name>]`) so it resumes passing traffic. Idempotent — safe to call on an already-enabled interface. To take an interface offline use `disable_interface`. Returns the updated interface detail after enabling, confirming its new running state.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_interface

**Disable a Network Interface** · Risk: **write-idempotent**

Disable an active interface (`/interface disable [find name=<name>]`) so it stops forwarding traffic while remaining fully configured. Idempotent — safe to call on an already-disabled interface. To bring an interface back up use `enable_interface`. Returns the updated interface detail after disabling, confirming its new state.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## reset_interface_counters

**Reset counters on one interface** · Risk: **destructive**

Reset traffic counters for one stable interface .id from list_interfaces with show_ids. Discards history for that interface. Confirm explicitly. Read fresh values with get_interface_stats.

| Parameter | Required | Definition                                        |
| --------- | -------- | ------------------------------------------------- |
| `id`      | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}` |
| `confirm` | Yes      | `{"type":"boolean"}`                              |

## update_interface

**Edit an existing interface** · Risk: **destructive**

Update one interface by exact name. Supports disabled, name, MTU, L2 MTU and comment where the driver allows it. Only supplied settings change. Only comment can be unset. Disabling an interface can disconnect management access. Confirm explicitly.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                   |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`     | Yes      | Existing interface name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                               |
| `confirm`  | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `disabled` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`    | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `comment`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name` | No       | New unique interface name `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                             |
| `mtu`      | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
| `l2mtu`    | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
