---
title: "Automation Studio"
description: "Address planning, network validation and incident workflows."
---

## Tools

- [Extract structured RouterOS rows](#parse_routeros_output)
- [Reconcile IPv4 space](#plan_ip_allocation)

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
