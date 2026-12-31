---
title: "Switch — Settings"
description: "Hardware switch chips: mirroring, CPU flow control (`/interface ethernet switch`)."
---

## Tools

- [List Hardware Switch Chips](#list_switches)
- [Get Hardware Switch Chip Details](#get_switch)
- [Update Hardware Switch Chip Settings](#update_switch)

## list_switches

**List Hardware Switch Chips** · Risk: **read**

Lists hardware switch chips (`/interface ethernet switch`). Use to discover switch chip names and types present on the device before targeting a chip with get_switch or update_switch. Accepts optional `name_filter` and `type_filter` for partial-match filtering. Returns chip name, type, and mirror/flow-control configuration for each matching entry; returns an empty message if none match.

| Parameter     | Required | Definition                                           |
| ------------- | -------- | ---------------------------------------------------- |
| `show_ids`    | No       | Include stable RouterOS row IDs `{"type":"boolean"}` |
| `name_filter` | No       | Partial switch-name match `{"type":"string"}`        |
| `type_filter` | No       | Partial switch-type match `{"type":"string"}`        |

## get_switch

**Get Hardware Switch Chip Details** · Risk: **read**

Fetches full detail for a single hardware switch chip (`/interface ethernet switch print detail`). Check cpu-flow-control, mirror-source, mirror-target and mirror-egress-target here. Inspect mirror-ingress and mirror-egress with get_switch_port. Use an exact chip name or a stable RouterOS `.id` from list_switches. Returns detailed settings when the selector matches exactly one chip.

| Parameter   | Required | Definition                                                         |
| ----------- | -------- | ------------------------------------------------------------------ |
| `switch_id` | Yes      | Switch name (e.g. 'switch1') or RouterOS '.id' `{"type":"string"}` |

## update_switch

**Update Hardware Switch Chip Settings** · Risk: **write-idempotent**

Modifies settings on a hardware switch chip (`/interface ethernet switch set`) — use to configure port mirroring (SPAN), CPU flow control or Prestera hardware routing. QoS offloading is always enabled on current supported chips. `switch_id` accepts the chip name (e.g. 'switch1') or the RouterOS `.id` returned by list_switches.

cpu_flow_control: pauses CPU-bound traffic when the CPU port is congested.
mirror_source / mirror_target: span a port's traffic to a monitor port or 'cpu' (chip-dependent availability).
For per-port direction flags use update_switch_port. Clear a chip source or destination with 'none'. Review the target and confirm_mirroring before assigning a port.

Review VLAN and isolation changes over an independent management link. Chip-specific settings are read before and after the write.

| Parameter                                                 | Required | Definition                                                                                                                                                                                                        |
| --------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `l3_hw_offloading`                                        | No       | Prestera hardware routing. Review firewall and NAT policy on both ingress and egress ports before enabling. `{"type":"boolean"}`                                                                                  |
| `confirm_l3_offloading`                                   | No       | Set true only after reviewing the traffic path and CPU firewall policy when enabling hardware routing. `{"type":"boolean"}`                                                                                       |
| `drop_if_no_vlan_assignment_on_ports`                     | No       | Comma-separated switch ports. Review access to the management VLAN first. `{"type":"string","maxLength":4096}`                                                                                                    |
| `drop_if_invalid_or_src_port_not_member_of_vlan_on_ports` | No       | Comma-separated switch ports. Review access to the management VLAN first. `{"type":"string","maxLength":4096}`                                                                                                    |
| `mirror_egress_target`                                    | No       | Local egress analyzer port on 88E6393X, 88E6191X or 88E6190, or none. `{"type":"string","maxLength":255,"allOf":[{"pattern":"^(?!\\d+$\|\\*\|\\s)(?!.*\\s$)[^,;\\p{Cc}]+$"},{"pattern":"^(?!cpu$)"}]}`            |
| `unicast_fdb_timeout`                                     | No       | Unicast forwarding database timeout, e.g. 5m. `{"type":"string"}`                                                                                                                                                 |
| `bridge_type`                                             | No       | `{"type":"string","enum":["customer-vid-used-as-lookup-vid","service-vid-used-as-lookup-vid"]}`                                                                                                                   |
| `unknown_vlan_lookup_mode`                                | No       | `{"type":"string","enum":["ivl","svl"]}`                                                                                                                                                                          |
| `forward_unknown_vlan`                                    | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `use_svid_in_one2one_vlan_lookup`                         | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `use_cvid_in_one2one_vlan_lookup`                         | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `mac_level_isolation`                                     | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `multicast_lookup_mode`                                   | No       | `{"type":"string","enum":["dst-mac-and-vid-always","dst-ip-and-vid-for-ipv4"]}`                                                                                                                                   |
| `override_existing_when_ufdb_full`                        | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `mirror_source`                                           | No       | Exact source port on this chip, or none. Prestera uses per-port direction flags. `{"type":"string","maxLength":255,"allOf":[{"pattern":"^(?!\\d+$\|\\*\|\\s)(?!.*\\s$)[^,;\\p{Cc}]+$"},{"pattern":"^(?!cpu$)"}]}` |
| `mirror_target`                                           | No       | Exact local monitor port, cpu on supported chips, or none. Check for CPU loops across bridged chips. `{"type":"string","maxLength":255,"pattern":"^(?!\\d+$\|\\*\|\\s)(?!.*\\s$)[^,;\\p{Cc}]+$"}`                 |
| `confirm_mirroring`                                       | No       | Confirm authorization to copy traffic and review the local analyzer destination before enabling a direction or assigning a port. `{"type":"boolean"}`                                                             |
| `unset`                                                   | No       | `{"type":"array","items":{"type":"string","enum":["cpu-flow-control","cpu_flow_control"]}}`                                                                                                                       |
| `switch_id`                                               | Yes      | Switch name (e.g. 'switch1') or RouterOS '.id' `{"type":"string"}`                                                                                                                                                |
| `name`                                                    | No       | Rename the switch `{"type":"string"}`                                                                                                                                                                             |
| `cpu_flow_control`                                        | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `mirror_egress`                                           | No       | Rejected legacy argument. Use update_switch_port with port_id and a boolean mirror_egress. `{"type":"string"}`                                                                                                    |
| `switch_all_ports`                                        | No       | Switch all ports together (RB450G/RB435G/RB850Gx2 only) `{"type":"boolean"}`                                                                                                                                      |
