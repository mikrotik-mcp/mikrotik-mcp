---
title: "Automation Studio"
description: "Address planning, network validation and incident workflows."
---

## Tools

- [Reconcile IPv4 space](#plan_ip_allocation)

## plan_ip_allocation

**Reconcile IPv4 space** · Risk: **read**

Plan aligned IPv4 candidates from supplied occupied ranges and NetBox IP results. Use hosts=1 for individual addresses. Reports union coverage and overlap witnesses. An omitted reservation can invalidate the plan. No writes.

| Parameter  | Required | Definition                                                                                                                                                                                                                    |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pool`     | Yes      | `{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}`                                                                                                                                                      |
| `hosts`    | Yes      | `{"type":"integer","minimum":1,"maximum":65534}`                                                                                                                                                                              |
| `occupied` | Yes      | `{"maxItems":4096,"type":"array","items":{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}}`                                                                                                             |
| `netbox`   | Yes      | `{"default":[],"maxItems":4096,"type":"array","items":{"type":"object","properties":{"address":{"type":"string","maxLength":18,"pattern":"^[0-9.]+(?:\\/\\d{1,2})?$"}},"required":["address"],"additionalProperties":false}}` |
