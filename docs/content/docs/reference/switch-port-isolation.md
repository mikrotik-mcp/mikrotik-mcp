---
title: "Switch — Port Isolation"
description: "Hardware port isolation / forwarding overrides (`/interface ethernet switch port-isolation`)."
---

## Tools

- [Manage a CRS Port Isolation Rule](#manage_switch_port_isolation_rule)
- [Set an Initial Switch Port Override](#add_switch_port_isolation)
- [List Switch Port Isolation Entries](#list_switch_port_isolation)
- [Get Switch Port Isolation Entry](#get_switch_port_isolation)
- [Update Switch Port Isolation Entry](#update_switch_port_isolation)
- [Clear a Switch Port Forwarding Override](#remove_switch_port_isolation)

## manage_switch_port_isolation_rule

**Manage a CRS Port Isolation Rule** · Risk: **dangerous**

Manage one static CRS1xx/2xx isolation or leakage rule. Add with explicit ports and type. Set or remove by stable id. Check management access first. For fixed per-port forwarding overrides use update_switch_port_isolation. (/interface ethernet switch port-isolation manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter             | Required | Definition                                                                                                                                                                                                                                                                 |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ports`               | No       | Comma-separated switch ports. Review access to the management VLAN first. `{"type":"string","maxLength":4096}`                                                                                                                                                             |
| `type`                | No       | src matches ingress, dst matches egress. `{"type":"string","enum":["src","dst"]}`                                                                                                                                                                                          |
| `forwarding_type`     | No       | Forwarding types. Comma-separated choices from bridged, routed. `{"type":"string","maxLength":255}`                                                                                                                                                                        |
| `traffic_type`        | No       | Comma-separated unicast, multicast, broadcast or an explicit empty string for protocol-only rules. `{"anyOf":[{"description":"Traffic types. Comma-separated choices from unicast, multicast, broadcast.","type":"string","maxLength":255},{"type":"string","const":""}]}` |
| `registration_status` | No       | Comma-separated known, unknown or an explicit empty string for protocol-only rules. `{"anyOf":[{"description":"Registration status. Comma-separated choices from known, unknown.","type":"string","maxLength":255},{"type":"string","const":""}]}`                         |
| `protocol_type`       | No       | Protocols. Comma-separated choices from arp, nd, dhcpv4, dhcpv6, ripv1. `{"type":"string","maxLength":255}`                                                                                                                                                                |
| `flow_id`             | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                                      |
| `mac_profile`         | No       | `{"type":"string","enum":["promiscuous","isolated","community1","community2"]}`                                                                                                                                                                                            |
| `port_profile`        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                                      |
| `vlan_profile`        | No       | `{"type":"string","enum":["promiscuous","isolated","community1","community2"]}`                                                                                                                                                                                            |
| `disabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                       |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                                        |
| `action`              | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                                                                                                          |
| `id`                  | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                          |
| `confirm`             | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                                        |
| `reason`              | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                          |

## add_switch_port_isolation

**Set an Initial Switch Port Override** · Risk: **write**

Configure forwarding_override on one existing switch port without replacing a configured override. RouterOS uses set on fixed port rows. Empty overrides can block all forwarding. Use update_switch_port_isolation to change an existing value.

| Parameter                   | Required | Definition                                                                                                                                                     |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`                      | Yes      | Source port name or stable .id from list_switch_port_isolation. `{"type":"string","minLength":1}`                                                              |
| `forwarding_override`       | No       | Comma-separated switch ports or interface lists. An empty string blocks all forwarding on Marvell Prestera. Use unset to remove isolation. `{"type":"string"}` |
| `forwarding_override_ports` | No       | Compatibility alias for forwarding_override. `{"type":"string"}`                                                                                               |
| `comment`                   | No       | Unsupported on fixed port rows. Omit this legacy argument. `{"type":"string"}`                                                                                 |

## list_switch_port_isolation

**List Switch Port Isolation Entries** · Risk: **read**

List switch port rows with stable IDs. Compare forwarding-override with current-forwarding-override to see the resolved destinations. Filter source port names with port_filter.

| Parameter     | Required | Definition                                   |
| ------------- | -------- | -------------------------------------------- |
| `port_filter` | No       | Source port name pattern `{"type":"string"}` |

## get_switch_port_isolation

**Get Switch Port Isolation Entry** · Risk: **read**

Inspect one source port by name or stable .id, including configured and resolved forwarding overrides.

| Parameter      | Required | Definition                                                                                        |
| -------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `isolation_id` | Yes      | Source port name or stable .id from list_switch_port_isolation. `{"type":"string","minLength":1}` |

## update_switch_port_isolation

**Update Switch Port Isolation Entry** · Risk: **write-idempotent**

Replace the complete forwarding_override list of a switch port. On Marvell Prestera an empty string blocks all ingress forwarding from that port. Use unset=['forwarding-override'] to restore unrestricted default forwarding.

| Parameter                   | Required | Definition                                                                                                                                                                                                                                                                          |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolation_id`              | Yes      | Source port name or stable .id from list_switch_port_isolation. `{"type":"string","minLength":1}`                                                                                                                                                                                   |
| `forwarding_override`       | No       | Comma-separated switch ports or interface lists. An empty string blocks all forwarding on Marvell Prestera. Use unset to remove isolation. `{"type":"string"}`                                                                                                                      |
| `forwarding_override_ports` | No       | Compatibility alias for forwarding_override. `{"type":"string"}`                                                                                                                                                                                                                    |
| `comment`                   | No       | Unsupported on fixed port rows. Omit this legacy argument. `{"type":"string"}`                                                                                                                                                                                                      |
| `unset`                     | No       | Use ['forwarding-override'] to restore default forwarding. This can open access to other ports. `{"minItems":1,"maxItems":1,"type":"array","items":{"type":"string","enum":["forwarding-override","forwarding_override","forwarding-override-ports","forwarding_override_ports"]}}` |

## remove_switch_port_isolation

**Clear a Switch Port Forwarding Override** · Risk: **destructive**

Restore default forwarding with unset forwarding-override. The hardware port remains. This can permit traffic to previously isolated ports.

| Parameter      | Required | Definition                                                                                        |
| -------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `isolation_id` | Yes      | Source port name or stable .id from list_switch_port_isolation. `{"type":"string","minLength":1}` |
