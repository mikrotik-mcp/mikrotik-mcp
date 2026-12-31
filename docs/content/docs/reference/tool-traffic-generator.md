---
title: "Traffic Generator"
description: "Synthetic traffic: ports, streams and run control (`/tool traffic-generator`)."
---

## Tools

- [Add Traffic Generator Port](#add_traffic_generator_port)
- [List Traffic Generator Ports](#list_traffic_generator_ports)
- [Remove Traffic Generator Port](#remove_traffic_generator_port)
- [Add Traffic Generator Stream](#add_traffic_generator_stream)
- [List Traffic Generator Streams](#list_traffic_generator_streams)
- [Remove Traffic Generator Stream](#remove_traffic_generator_stream)
- [Start Traffic Generator](#start_traffic_generator)
- [Stop Traffic Generator](#stop_traffic_generator)
- [Copy an approved traffic template inside a disconnected lab](#copy_lab_traffic_template)
- [Run a one-frame generator self-test on an empty local bridge](#test_local_generator_fixture)

## add_traffic_generator_port

**Add Traffic Generator Port** · Risk: **write**

Adds a traffic-generator port (`/tool traffic-generator port add`), binding a logical name to a physical interface — required before any stream can reference that interface. For listing existing ports use list_traffic_generator_ports; for defining what to transmit on a port use add_traffic_generator_stream. Returns the newly created port's detail.

| Parameter   | Required | Definition                           |
| ----------- | -------- | ------------------------------------ |
| `name`      | Yes      | `{"type":"string"}`                  |
| `interface` | Yes      | `{"type":"string"}`                  |
| `disabled`  | No       | `{"default":false,"type":"boolean"}` |

## list_traffic_generator_ports

**List Traffic Generator Ports** · Risk: **read**

Lists traffic-generator port entries (`/tool traffic-generator port print`) — returns the name-to-interface bindings that streams reference. Optionally filter by name substring (name_filter). For stream definitions use list_traffic_generator_streams.

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |

## remove_traffic_generator_port

**Remove Traffic Generator Port** · Risk: **destructive**

Removes a traffic-generator port (`/tool traffic-generator port remove`) — destroys the interface binding, which also invalidates any streams referencing it. Accepts the port name or RouterOS `.id` (e.g. `*1`) from list_traffic_generator_ports. Verifies existence before attempting removal. For removing streams use remove_traffic_generator_stream.

| Parameter | Required | Definition                                      |
| --------- | -------- | ----------------------------------------------- |
| `port_id` | Yes      | Port name or RouterOS '.id' `{"type":"string"}` |

## add_traffic_generator_stream

**Add Traffic Generator Stream** · Risk: **write**

Adds a traffic-generator stream (`/tool traffic-generator stream add`) — defines what to transmit on a named port: packet template (name of an existing packet-template to send), packet size or range, and transmit rate in bits/second. The referenced port must already exist (use add_traffic_generator_port). For listing streams use list_traffic_generator_streams; to begin transmission use start_traffic_generator. Returns the created stream's detail.

| Parameter     | Required | Definition                                                                                           |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `name`        | Yes      | `{"type":"string"}`                                                                                  |
| `port`        | Yes      | Traffic-generator port name `{"type":"string"}`                                                      |
| `tx_template` | No       | Packet-template name to transmit `{"type":"string"}`                                                 |
| `packet_size` | No       | Packet size or range `{"type":"string"}`                                                             |
| `tx_rate`     | No       | Transmit rate in bits/second `{"type":"string"}`                                                     |
| `num`         | No       | Stream number (0-15) `{"type":"integer","minimum":0,"maximum":15}`                                   |
| `pps`         | No       | Target throughput in packets per second `{"type":"integer","minimum":0,"maximum":9007199254740991}`  |
| `mbps`        | No       | Target throughput in megabits per second `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `comment`     | No       | `{"type":"string"}`                                                                                  |
| `disabled`    | No       | `{"default":false,"type":"boolean"}`                                                                 |

## list_traffic_generator_streams

**List Traffic Generator Streams** · Risk: **read**

Lists traffic-generator stream definitions (`/tool traffic-generator stream print`) — shows name, port binding, packet template, packet size, and transmit rate for each configured stream. Optionally filter by name substring (name_filter) or exact port name (port_filter). For port bindings use list_traffic_generator_ports.

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |
| `port_filter` | No       | `{"type":"string"}` |

## remove_traffic_generator_stream

**Remove Traffic Generator Stream** · Risk: **destructive**

Removes a traffic-generator stream (`/tool traffic-generator stream remove`) — deletes the transmit definition without affecting the port it referenced. Accepts the stream name or RouterOS `.id` (e.g. `*1`) from list_traffic_generator_streams. Verifies existence before removal. For removing the port binding use remove_traffic_generator_port.

| Parameter   | Required | Definition                                        |
| ----------- | -------- | ------------------------------------------------- |
| `stream_id` | Yes      | Stream name or RouterOS '.id' `{"type":"string"}` |

## start_traffic_generator

**Start Traffic Generator** · Risk: **write**

Starts the traffic generator (`/tool traffic-generator start`) — begins transmitting packets for all enabled streams on their configured ports. Accepts an optional duration in seconds; omit to run until explicitly halted with stop_traffic_generator. Requires ports (add_traffic_generator_port) and streams (add_traffic_generator_stream) to be configured first.

| Parameter  | Required | Definition                                                                                                             |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `duration` | No       | Optional run duration in seconds (else runs until stopped) `{"type":"integer","minimum":1,"maximum":9007199254740991}` |

## stop_traffic_generator

**Stop Traffic Generator** · Risk: **write**

Stops a running traffic generator (`/tool traffic-generator stop`) — halts all active stream transmission immediately. Use when a timed run (start_traffic_generator with duration) needs to be aborted early, or when the generator was started without a duration limit.

No tool-specific parameters.

## copy_lab_traffic_template

**Copy an approved traffic template inside a disconnected lab** · Risk: **dangerous**

Add one standard or raw template by copying a pre-approved local fixture on the mcp-bench generator port of the empty mcp-lab bridge. Bridge and source must have comment approved-offline-fixture. Use an exclusive lab with no streams. No custom headers, payloads, destinations or packet transmission. Requires RouterOS copy-from support.

| Parameter       | Required | Definition                                                                                                                                                                        |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`          | Yes      | `{"type":"string","enum":["standard","raw"]}`                                                                                                                                     |
| `source_id`     | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `name`          | Yes      | `{"type":"string","pattern":"^lab-[a-z][a-z0-9-]{0,30}$"}`                                                                                                                        |
| `exclusive_lab` | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `confirm_copy`  | Yes      | Repeat kind, source .id and new name separated by spaces. `{"type":"string"}`                                                                                                     |
| `reason`        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## test_local_generator_fixture

**Run a one-frame generator self-test on an empty local bridge** · Risk: **dangerous**

Check the local generator using only the pre-approved standard lab-selftest MAC fixture on mcp-bench. Requires an exclusive offline lab and the empty mcp-lab bridge. One 64-byte frame at one packet per second for at most one second. No streams, raw template, physical port, destination or rate input. Reports local generator counters only. Cannot measure path throughput.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exclusive_lab`   | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `confirm_fixture` | Yes      | `{"type":"string","const":"mcp-lab mcp-bench lab-selftest"}`                                                                                                                      |
| `as_value`        | No       | Return only the two local packet counters as JSON on supported RouterOS 7 devices. All fixture limits stay fixed. `{"type":"boolean"}`                                            |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
