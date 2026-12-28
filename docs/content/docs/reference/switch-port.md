---
title: "Switch — Ports"
description: "Per-port switch chip VLAN settings (`/interface ethernet switch port`)."
---

## Tools

- [List Switch Chip Ports](#list_switch_ports)
- [Get Switch Chip Port Details](#get_switch_port)
- [Update Switch Chip Port VLAN Settings](#update_switch_port)

## list_switch_ports

**List Switch Chip Ports** · Risk: **read**

List all switch chip ports (`/interface ethernet switch port print`) — the hardware-level per-port VLAN configuration entries on RouterOS switch chips. Use this to discover port names and their current vlan-mode, vlan-header, and default-vlan-id (PVID) settings before updating them. For a single port's full detail use get_switch_port; to change settings use update_switch_port. Optional filters narrow results by partial port name or owning switch (e.g. 'switch1'). Returns all matching port rows including VLAN mode, tag-header treatment, and PVID.

| Parameter       | Required | Definition                                                  |
| --------------- | -------- | ----------------------------------------------------------- |
| `show_ids`      | No       | Include stable RouterOS row IDs `{"type":"boolean"}`        |
| `name_filter`   | No       | Partial port-name match `{"type":"string"}`                 |
| `switch_filter` | No       | Filter by owning switch, e.g. 'switch1' `{"type":"string"}` |

## get_switch_port

**Get Switch Chip Port Details** · Risk: **read**

Retrieve detailed settings for a single switch chip port (`/interface ethernet switch port print detail`) by port name (e.g. 'ether1') or RouterOS '.id' from list_switch_ports. Use this when you need the full attribute set of one port before updating it; for all ports use list_switch_ports; to change settings use update_switch_port. Returns a detailed view of vlan-mode, vlan-header, default-vlan-id, and force-vlan-id for the matched port.

| Parameter | Required | Definition                                                      |
| --------- | -------- | --------------------------------------------------------------- |
| `port_id` | Yes      | Port name (e.g. 'ether1') or RouterOS '.id' `{"type":"string"}` |

## update_switch_port

**Update Switch Chip Port VLAN Settings** · Risk: **write-idempotent**

Set VLAN settings, Prestera storm control or hardware routing on a switch port (`/interface ethernet switch port set`) — controls how the port handles 802.1Q VLAN tags at the chip level (PVID, enforcement mode, tag treatment). To inspect current settings first use get_switch_port or list_switch_ports. port_id accepts a port name (e.g. 'ether1') or the '.id' returned by list_switch_ports. Returns the updated port's full detail on success.

Notes:
vlan_mode: 'disabled' (ignore VLAN table), 'fallback', 'check', or
'secure' (strict VLAN table enforcement).
vlan_header: how the egress VLAN tag is handled — 'leave-as-is',
'always-strip', or 'add-if-missing'.
default_vlan_id: PVID for untagged ingress ('auto' or 0 to 4095).

| Parameter                  | Required | Definition                                                                                                                                                           |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `l3_hw_offloading`         | No       | Prestera hardware routing. Review firewall and NAT policy on both ingress and egress ports before enabling. `{"type":"boolean"}`                                     |
| `confirm_l3_offloading`    | No       | Set true only after reviewing the traffic path and CPU firewall policy when enabling hardware routing. `{"type":"boolean"}`                                          |
| `storm_rate`               | No       | Prestera storm limit as a percentage of link speed. Some 10 Gbps ports enforce limits incorrectly at lower speeds. `{"type":"integer","minimum":0,"maximum":100}`    |
| `limit_broadcasts`         | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `limit_unknown_unicasts`   | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `limit_unknown_multicasts` | No       | On 98DX224S, 98DX226S, 98DX2528 and 98DX3236 this limits all multicast traffic. `{"type":"boolean"}`                                                                 |
| `unset`                    | No       | `{"type":"array","items":{"type":"string","enum":["ingress-rate","ingress_rate","egress-rate","egress_rate"]}}`                                                      |
| `port_id`                  | Yes      | Port name (e.g. 'ether1') or RouterOS '.id' `{"type":"string"}`                                                                                                      |
| `ingress_rate`             | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `egress_rate`              | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `default_vlan_id`          | No       | Switch PVID, auto or 0 to 4095 `{"anyOf":[{"type":"string","const":"auto"},{"type":"integer","minimum":0,"maximum":4095},{"type":"string","pattern":"^\\d{1,4}$"}]}` |
| `vlan_mode`                | No       | `{"type":"string","enum":["disabled","fallback","check","secure"]}`                                                                                                  |
| `vlan_header`              | No       | `{"type":"string","enum":["leave-as-is","always-strip","add-if-missing"]}`                                                                                           |
| `force_vlan_id`            | No       | `{"type":"boolean"}`                                                                                                                                                 |
