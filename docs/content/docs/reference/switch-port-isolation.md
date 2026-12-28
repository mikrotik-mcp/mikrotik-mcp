---
title: "Switch — Port Isolation"
description: "Hardware port isolation / forwarding overrides (`/interface ethernet switch port-isolation`)."
---

## Tools

- [Set an Initial Switch Port Override](#add_switch_port_isolation)
- [List Switch Port Isolation Entries](#list_switch_port_isolation)
- [Get Switch Port Isolation Entry](#get_switch_port_isolation)
- [Update Switch Port Isolation Entry](#update_switch_port_isolation)
- [Clear a Switch Port Forwarding Override](#remove_switch_port_isolation)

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
