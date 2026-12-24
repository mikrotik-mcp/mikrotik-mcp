---
title: "Automation Studio"
description: "Address planning, network validation and incident workflows."
---

## Tools

- [Audit DHCP reservations and ARP conflicts](#find_orphan_reservations)
- [Read NetBox IPv4 inventory](#compare_netbox_inventory)
- [Rehearse network failures](#analyze_failure_impact)
- [Extract structured RouterOS rows](#parse_routeros_output)
- [Reconcile IPv4 space](#plan_ip_allocation)

## find_orphan_reservations

**Audit DHCP reservations and ARP conflicts** · Risk: **read**

Read live DHCP leases and IPv4 ARP. Report non-bound static reservations older than the threshold and IPs observed with multiple MACs. A stale record or overlapping VRFs can explain a finding. Never releases an address.

| Parameter | Required | Definition                                                    |
| --------- | -------- | ------------------------------------------------------------- |
| `days`    | Yes      | `{"default":180,"type":"integer","minimum":1,"maximum":3650}` |

## compare_netbox_inventory

**Read NetBox IPv4 inventory** · Risk: **read**

Fetch the server-configured device-specific NetBox IPv4 selection and reconcile supplied host addresses and occupied ranges. Requires a scoped read token on the server. Returns IPs and a candidate plan without reserving addresses.

| Parameter  | Required | Definition                                                                                                        |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------- |
| `pool`     | Yes      | `{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}`                                          |
| `hosts`    | Yes      | `{"type":"integer","minimum":1,"maximum":65534}`                                                                  |
| `occupied` | Yes      | `{"maxItems":4096,"type":"array","items":{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}}` |

## analyze_failure_impact

**Rehearse network failures** · Risk: **read**

Trace ordered directed next hops toward a declared exit before and after specified node outages. Detect loops, stranded nodes and changed paths. Offline topology model only, no protocol convergence or firewall inference.

| Parameter | Required | Definition                                                                                                                                                                                                                                                          |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodes`   | Yes      | `{"minItems":2,"maxItems":32,"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,30}$"}}`                                                                                                                                                          |
| `links`   | Yes      | `{"minItems":1,"maxItems":128,"type":"array","items":{"type":"object","properties":{"from":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,30}$"},"to":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,30}$"}},"required":["from","to"],"additionalProperties":false}}` |
| `exit`    | Yes      | `{"type":"string","pattern":"^[a-z][a-z0-9-]{0,30}$"}`                                                                                                                                                                                                              |
| `failed`  | Yes      | `{"default":[],"maxItems":32,"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,30}$"}}`                                                                                                                                                          |

## parse_routeros_output

**Extract structured RouterOS rows** · Risk: **read**

Apply a reusable JSON filter, projection or aggregation to supplied sanitized RouterOS print text (key-value, columnar or detail). Remove credentials before submission. No router I/O.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `text`    | Yes      | `{"type":"string","minLength":1,"maxLength":100000}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `query`   | Yes      | `{"type":"object","properties":{"where":{"maxItems":12,"type":"array","items":{"type":"object","properties":{"field":{"type":"string","minLength":1,"maxLength":100},"op":{"type":"string","enum":["eq","contains","gt","lt"]},"value":{"type":"string","maxLength":200}},"required":["field","op","value"],"additionalProperties":false}},"groupBy":{"type":"string","minLength":1,"maxLength":100},"aggregate":{"type":"string","enum":["sum","avg","count"]},"field":{"type":"string","minLength":1,"maxLength":100},"select":{"minItems":1,"maxItems":50,"type":"array","items":{"type":"string","minLength":1,"maxLength":100}},"orderBy":{"type":"string","minLength":1,"maxLength":100},"direction":{"default":"desc","type":"string","enum":["asc","desc"]},"limit":{"default":25,"type":"integer","minimum":1,"maximum":250}},"required":["direction","limit"],"additionalProperties":false}` |

## plan_ip_allocation

**Reconcile IPv4 space** · Risk: **read**

Plan aligned IPv4 candidates from supplied occupied ranges and NetBox IP results. Use hosts=1 for individual addresses. Reports union coverage and overlap witnesses. An omitted reservation can invalidate the plan. No writes.

| Parameter  | Required | Definition                                                                                                                                                                                                                    |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pool`     | Yes      | `{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}`                                                                                                                                                      |
| `hosts`    | Yes      | `{"type":"integer","minimum":1,"maximum":65534}`                                                                                                                                                                              |
| `occupied` | Yes      | `{"maxItems":4096,"type":"array","items":{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}}`                                                                                                             |
| `netbox`   | Yes      | `{"default":[],"maxItems":4096,"type":"array","items":{"type":"object","properties":{"address":{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}},"required":["address"],"additionalProperties":false}}` |
