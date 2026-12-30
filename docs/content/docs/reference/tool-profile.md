---
title: "Profile"
description: "CPU usage profiler by subsystem (`/tool profile`)."
---

## Tools

- [Sample CPU Usage by Process](#profile_cpu)

## profile_cpu

**Sample CPU Usage by Process** · Risk: **read**

Sample CPU usage by RouterOS process. Omit cpu or use total for average load across cores. Use all for a per-core breakdown or a zero-based index for one core. Single-core routers have only the default view. Allow several frames for process data.

| Parameter               | Required | Definition                                                                                                                                                                                                            |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `duration`              | No       | Sampling duration in seconds. `{"default":5,"type":"integer","minimum":1,"maximum":9007199254740991}`                                                                                                                 |
| `cpu`                   | No       | total (default), all, or a zero-based CPU index as an integer or decimal string. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:total\|all\|0\|[1-9]\\d*)$"}]}` |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                          |
| `as_value`              | No       | RouterOS 7. Return the final process sample as JSON with native usage values. `{"type":"boolean"}`                                                                                                                    |
| `freeze_frame_interval` | No       | Seconds between frames, in millisecond increments. Must not exceed duration. `{"type":"number","minimum":0.02,"maximum":30,"multipleOf":0.001}`                                                                       |
