---
title: "Network Flight Recorder"
description: "Durable bounded pre/post-incident telemetry, off-router log metadata and MCP change correlation."
---

## Tools

- [Replace recorder workflows](#save_event_workflows)
- [Replay a draft workflow](#preview_event_workflow)
- [Classify log observations](#normalize_router_logs)
- [Group recorded incidents](#correlate_network_events)
- [Save router expectations](#create_network_intent)
- [Check recorded router state](#validate_network_intent)
- [Replay network observations](#find_network_changes)
- [Read Network Flight Recorder](#get_flight_recorder)
- [Configure Network Flight Recorder](#configure_flight_recorder)
- [Freeze Network Incident Evidence](#freeze_network_incident)
- [Export Network Incident Evidence](#export_network_incident)

## save_event_workflows

**Replace recorder workflows** · Risk: **write**

Save up to eight named device workflows using the revision from get_flight_recorder (initially 0). Requires active recording to run. Trigger on violated expectation, require all guards to pass, then journal, freeze evidence, propose failover or request a switch. A switch requires separate one-shot arm_service_routing authorization bound to this revision and exit. Saving never arms a route. Cooldown in seconds.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flows`    | Yes      | `{"maxItems":8,"type":"array","items":{"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":64},"enabled":{"type":"boolean"},"trigger":{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false},"guards":{"maxItems":4,"type":"array","items":{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false}},"consecutive":{"type":"integer","minimum":1,"maximum":10},"cooldown":{"type":"integer","minimum":60,"maximum":86400},"action":{"type":"string","enum":["journal","freeze","propose failover","switch route"]},"route":{"type":"object","properties":{"policyId":{"type":"string","format":"uuid","pattern":"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\|00000000-0000-0000-0000-000000000000\|ffffffff-ffff-ffff-ffff-ffffffffffff)$"},"table":{"type":"string","minLength":1,"maxLength":64}},"required":["policyId","table"],"additionalProperties":false}},"required":["name","enabled","trigger","guards","consecutive","cooldown","action"],"additionalProperties":false}}` |
| `revision` | Yes      | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## preview_event_workflow

**Replay a draft workflow** · Risk: **read**

Dry-run a draft as enabled over retained samples without actions, starting with no prior cooldown.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Yes      | `{"type":"string","minLength":1,"maxLength":64}`                                                                                                                                                                                                                                                                                                                                                                                  |
| `enabled`     | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                              |
| `trigger`     | Yes      | `{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false}`                                       |
| `guards`      | Yes      | `{"maxItems":4,"type":"array","items":{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false}}` |
| `consecutive` | Yes      | `{"type":"integer","minimum":1,"maximum":10}`                                                                                                                                                                                                                                                                                                                                                                                     |
| `cooldown`    | Yes      | `{"type":"integer","minimum":60,"maximum":86400}`                                                                                                                                                                                                                                                                                                                                                                                 |
| `action`      | Yes      | `{"type":"string","enum":["journal","freeze","propose failover","switch route"]}`                                                                                                                                                                                                                                                                                                                                                 |
| `route`       | No       | `{"type":"object","properties":{"policyId":{"type":"string","format":"uuid","pattern":"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\|00000000-0000-0000-0000-000000000000\|ffffffff-ffff-ffff-ffff-ffffffffffff)$"},"table":{"type":"string","minLength":1,"maxLength":64}},"required":["policyId","table"],"additionalProperties":false}`                                          |

## normalize_router_logs

**Classify log observations** · Risk: **read**

Classify supplied sanitized RouterOS log rows. No raw messages in the result. Use host receive timestamps in milliseconds. Remove secrets before submitting.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rows`    | Yes      | `{"maxItems":250,"type":"array","items":{"type":"object","properties":{"at":{"type":"integer","minimum":0,"maximum":9007199254740991},"message":{"type":"string","maxLength":512},"topics":{"type":"string","maxLength":100}},"required":["at","message"],"additionalProperties":false}}` |

## correlate_network_events

**Group recorded incidents** · Risk: **read**

Group local Flight Recorder events by receive time, with recurring event counts. Window starts at the first event in each group. Correlation is not proof of cause.

| Parameter       | Required | Definition                                                    |
| --------------- | -------- | ------------------------------------------------------------- |
| `windowSeconds` | Yes      | `{"default":120,"type":"integer","minimum":1,"maximum":3600}` |

## create_network_intent

**Save router expectations** · Risk: **write**

Replace the local checks for this device. Management ms measures resource read time. Event metrics count newly observed classified logs per complete poll since baseline. Event and duration limits are maxima. CPU and memory are maximum percentages, default routes is a minimum main-table count. Interface checks need a name. No router writes.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`  | Yes      | `{"minItems":1,"maxItems":12,"type":"array","items":{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false}}` |

## validate_network_intent

**Check recorded router state** · Risk: **read**

Compare supplied or saved expectations against the last retained sample. Includes observed time, violations, unknowns and remediation advice. This is historical evidence.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`  | No       | `{"minItems":1,"maxItems":12,"type":"array","items":{"type":"object","properties":{"metric":{"type":"string","enum":["cpu","memory","interface","default routes","management","management ms","login failures","link interruptions","configuration events"]},"limit":{"type":"integer","minimum":0,"maximum":60000},"name":{"default":"","type":"string","maxLength":100}},"required":["metric","limit","name"],"additionalProperties":false}}` |

## find_network_changes

**Replay network observations** · Risk: **read**

Replay retained observations from the last completed sample at or before from through to (Unix milliseconds). Set both equal for point-in-time state. Filter by IP, MAC, route or interface. Missing observations do not prove removal. Inventory requires opt-in.

| Parameter | Required | Definition                                                  |
| --------- | -------- | ----------------------------------------------------------- |
| `from`    | Yes      | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `to`      | Yes      | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `query`   | No       | `{"type":"string","maxLength":128}`                         |

## get_flight_recorder

**Read Network Flight Recorder** · Risk: **read**

Read bounded persistent telemetry, off-router log metadata, capture gaps and frozen incidents for this router. No active probes. Times are host receipt times; correlation never proves cause, identity or a network outage.

No tool-specific parameters.

## configure_flight_recorder

**Configure Network Flight Recorder** · Risk: **write**

Explicitly enable/disable periodic read-only router collection and local retention. intervalSeconds, windowMinutes and retentionDays keep their saved value when left out (first use: 60 s, 60 min, 7 days). No router configuration writes. inventory=true also retains IP, MAC, Wi-Fi and IPv4 route metadata in samples and exports. Stores bounded resources, interface state, classified log metadata and MCP write/failure metadata; no raw messages or credentials. Requires the MCP process to stay running. SSH polling can miss logs; not a lossless syslog service.

| Parameter         | Required | Definition                                      |
| ----------------- | -------- | ----------------------------------------------- |
| `enabled`         | Yes      | `{"type":"boolean"}`                            |
| `inventory`       | No       | `{"type":"boolean"}`                            |
| `adaptive`        | No       | `{"type":"boolean"}`                            |
| `intervalSeconds` | No       | `{"type":"integer","minimum":30,"maximum":300}` |
| `windowMinutes`   | No       | `{"type":"integer","minimum":15,"maximum":360}` |
| `retentionDays`   | No       | `{"type":"integer","minimum":1,"maximum":30}`   |

## freeze_network_incident

**Freeze Network Incident Evidence** · Risk: **write**

Preserve this router's available rolling evidence plus two minutes of future samples when recording is enabled. Local operation only. Empty history stays empty; cannot recover past logs. Maximum 30 incidents, configured age retention.

| Parameter | Required | Definition                                        |
| --------- | -------- | ------------------------------------------------- |
| `title`   | Yes      | `{"type":"string","minLength":1,"maxLength":120}` |

## export_network_incident

**Export Network Incident Evidence** · Risk: **read**

Export a device-scoped frozen incident with coverage gaps and separate router/receive timestamps. No raw logs or command bodies. Review device/interface names before sharing. Do not attribute an attack to a user based only on these observations.

| Parameter | Required | Definition                                                                                                                                                                                                               |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`      | Yes      | `{"type":"string","format":"uuid","pattern":"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\|00000000-0000-0000-0000-000000000000\|ffffffff-ffff-ffff-ffff-ffffffffffff)$"}` |
