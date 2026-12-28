---
title: "Queues / QoS"
description: "Queue types, queue trees and simple queues (`/queue`)."
---

## Tools

- [Create Queue Type (Qdisc)](#create_queue_type)
- [List Queue Types (Qdiscs)](#list_queue_types)
- [Get Queue Type Detail](#get_queue_type)
- [Update Queue Type Settings](#update_queue_type)
- [Remove Queue Type](#remove_queue_type)
- [Create Queue Tree Entry](#create_queue_tree)
- [List Queue Tree Entries](#list_queue_trees)
- [Get Queue Tree Entry Detail](#get_queue_tree)
- [Update Queue Tree Entry](#update_queue_tree)
- [Remove Queue Tree Entry](#remove_queue_tree)
- [Enable Queue Tree Entry](#enable_queue_tree)
- [Disable Queue Tree Entry](#disable_queue_tree)
- [Create Simple Queue](#create_simple_queue)
- [List Simple Queues](#list_simple_queues)
- [Get Simple Queue Detail](#get_simple_queue)
- [Update Simple Queue](#update_simple_queue)
- [Remove Simple Queue](#remove_simple_queue)
- [Enable Simple Queue](#enable_simple_queue)
- [Disable Simple Queue](#disable_simple_queue)

## create_queue_type

**Create Queue Type (Qdisc)** · Risk: **write**

Creates a named queue discipline (`/queue type`) — the algorithm (cake, codel, fq-codel, sfq, red, pcq, pfifo, bfifo, mq-pfifo, none) that controls how packets within a queue are scheduled and dropped. Queue types are referenced by name in `create_queue_tree` and `create_simple_queue` via their `queue` parameter. `kind` selects the discipline; remaining params are per-discipline options (e.g. cake_flowmode, cake_nat, pcq_rate, pcq_classifier, fq_codel_target). For hierarchical bandwidth shaping use `create_queue_tree`; for flat per-target rate limiting use `create_simple_queue`. Returns details of the created queue type.

| Parameter               | Required | Definition                                                                                                                                                           |
| ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `pfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `bfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1000,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                 |
| `sfq_perturb`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `sfq_allot`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":32767},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                         |
| `red_limit`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `red_min_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `red_max_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `red_burst`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                    |
| `red_avg_packet`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                         |
| `mq_pfifo_limit`        | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                |
| `codel_limit`           | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                |
| `fq_codel_limit`        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                |
| `fq_codel_quantum`      | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                |
| `fq_codel_flows`        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                |
| `pcq_limit`             | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                |
| `pcq_total_limit`       | No       | Total PCQ queue size in KiB `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                    |
| `cake_rtt_scheme`       | No       | `{"type":"string","enum":["none","datacentre","lan","metro","regional","internet","oceanic","satellite","interplanetary"]}`                                          |
| `codel_ce_threshold`    | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `codel_ecn`             | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `codel_interval`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `codel_target`          | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `fq_codel_ce_threshold` | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `fq_codel_ecn`          | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `fq_codel_memlimit`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `name`                  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                    |
| `kind`                  | No       | Defaults to cake. Copies inherit the source kind. `{"type":"string","enum":["codel","cake","fq-codel","sfq","red","pcq","pfifo","bfifo","mq-pfifo","none"]}`         |
| `cake_flowmode`         | No       | `{"type":"string","enum":["hosts","flows","flowblind","srchost","dsthost","triple-isolate","dual-srchost","dual-dsthost","host","flow","none"]}`                     |
| `cake_nat`              | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `cake_overhead`         | No       | `{"type":"integer","minimum":-64,"maximum":256}`                                                                                                                     |
| `cake_mpu`              | No       | `{"type":"integer","minimum":0,"maximum":256}`                                                                                                                       |
| `cake_diffserv`         | No       | `{"type":"string","enum":["precedence","besteffort","diffserv3","diffserv4","diffserv8"]}`                                                                           |
| `cake_ack_filter`       | No       | `{"type":"string","enum":["filter","aggressive","none"]}`                                                                                                            |
| `cake_rtt`              | No       | Round-trip time e.g. "50ms", "100ms" `{"type":"string"}`                                                                                                             |
| `cake_wash`             | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `cake_overhead_scheme`  | No       | `{"type":"string"}`                                                                                                                                                  |
| `cake_bandwidth`        | No       | CAKE shaper bandwidth e.g. "100M", "0" for unlimited `{"type":"string"}`                                                                                             |
| `cake_atm`              | No       | Link-layer ATM/PTM compensation `{"type":"string","enum":["none","atm","ptm"]}`                                                                                      |
| `cake_autorate_ingress` | No       | Automatic ingress rate estimation `{"type":"boolean"}`                                                                                                               |
| `cake_memlimit`         | No       | Override CAKE buffer memory limit `{"type":"string"}`                                                                                                                |
| `pcq_rate`              | No       | Bandwidth per flow e.g. "1M", "512k" `{"type":"string"}`                                                                                                             |
| `pcq_classifier`        | No       | Comma-separated classifiers e.g. "src-address,dst-address" `{"type":"string"}`                                                                                       |
| `pcq_burst_rate`        | No       | PCQ burst rate e.g. "1M" `{"type":"string"}`                                                                                                                         |
| `pcq_burst_threshold`   | No       | PCQ burst threshold e.g. "512k" `{"type":"string"}`                                                                                                                  |
| `pcq_burst_time`        | No       | PCQ burst time e.g. "10s" `{"type":"string"}`                                                                                                                        |
| `pcq_src_address_mask`  | No       | IPv4 src classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                   |
| `pcq_dst_address_mask`  | No       | IPv4 dst classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                   |
| `pcq_src_address6_mask` | No       | IPv6 src classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                 |
| `pcq_dst_address6_mask` | No       | IPv6 dst classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                 |
| `fq_codel_target`       | No       | Time e.g. "5ms", "100ms" `{"type":"string"}`                                                                                                                         |
| `fq_codel_interval`     | No       | Time e.g. "5ms", "100ms" `{"type":"string"}`                                                                                                                         |

## list_queue_types

**List Queue Types (Qdiscs)** · Risk: **read**

Lists all queue disciplines (`/queue type print`) configured on the device. Use `name_filter` (substring match) or `kind_filter` (exact kind) to narrow results. Returns all built-in and custom queue type entries. Use `get_queue_type` for full detail on a single entry. To list scheduling hierarchies use `list_queue_trees`; to list per-target rate limits use `list_simple_queues`.

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |
| `kind_filter` | No       | `{"type":"string"}` |

## get_queue_type

**Get Queue Type Detail** · Risk: **read**

Retrieves full detail for a single queue discipline (`/queue type print detail where name=...`). Resolves the `name` referenced in `create_queue_tree` or `create_simple_queue` via the `queue` field. Returns all parameters of that type, or a not-found message. Use `list_queue_types` to discover available names.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_queue_type

**Update Queue Type Settings** · Risk: **write-idempotent**

Modifies one queue discipline by stable ID after resolving its current name. Supports renaming (`new_name`) and changing CoDel, FQ-CoDel, SFQ, FIFO, RED, CAKE or PCQ parameters (cake_flowmode, cake_nat, cake_overhead, pcq_rate, pcq_classifier, etc.). Use kind to switch the algorithm in place. This affects all queues using this type and can reset algorithm-specific parameters. Returns updated detail; if no parameters are provided returns 'No updates specified.' Use `get_queue_type` to confirm current values first.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `bfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1000,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                         |
| `sfq_perturb`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `sfq_allot`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":32767},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                                 |
| `red_limit`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `red_min_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `red_max_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `red_burst`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                            |
| `red_avg_packet`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string","pattern":"^(?:0x[0-9a-fA-F]+\|[0-9]+(?:\\.[0-9]+)?[kKMG]?)$"}]}`                                                                                                                 |
| `mq_pfifo_limit`        | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                                                                                                        |
| `codel_limit`           | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                        |
| `fq_codel_limit`        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                        |
| `fq_codel_quantum`      | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                        |
| `fq_codel_flows`        | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                        |
| `pcq_limit`             | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                                                                                                        |
| `pcq_total_limit`       | No       | Total PCQ queue size in KiB `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                                                                            |
| `kind`                  | No       | `{"type":"string","enum":["codel","cake","fq-codel","sfq","red","pcq","pfifo","bfifo","mq-pfifo","none"]}`                                                                                                                                                   |
| `cake_rtt_scheme`       | No       | `{"type":"string","enum":["none","datacentre","lan","metro","regional","internet","oceanic","satellite","interplanetary"]}`                                                                                                                                  |
| `codel_ce_threshold`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `codel_ecn`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `codel_interval`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `codel_target`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `fq_codel_ce_threshold` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `fq_codel_ecn`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `fq_codel_memlimit`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `fq_codel_target`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `fq_codel_interval`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_name`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `cake_flowmode`         | No       | `{"type":"string","enum":["hosts","flows","flowblind","srchost","dsthost","triple-isolate","dual-srchost","dual-dsthost","host","flow","none"]}`                                                                                                             |
| `cake_nat`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `cake_overhead`         | No       | `{"type":"integer","minimum":-64,"maximum":256}`                                                                                                                                                                                                             |
| `cake_mpu`              | No       | `{"type":"integer","minimum":0,"maximum":256}`                                                                                                                                                                                                               |
| `cake_diffserv`         | No       | `{"type":"string","enum":["precedence","besteffort","diffserv3","diffserv4","diffserv8"]}`                                                                                                                                                                   |
| `cake_ack_filter`       | No       | `{"type":"string","enum":["filter","aggressive","none"]}`                                                                                                                                                                                                    |
| `cake_rtt`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `cake_wash`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `cake_overhead_scheme`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `cake_bandwidth`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `cake_atm`              | No       | `{"type":"string","enum":["none","atm","ptm"]}`                                                                                                                                                                                                              |
| `cake_autorate_ingress` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `cake_memlimit`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_rate`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_classifier`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_burst_rate`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_burst_threshold`   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_burst_time`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pcq_src_address_mask`  | No       | `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                                |
| `pcq_dst_address_mask`  | No       | `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                                |
| `pcq_src_address6_mask` | No       | `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                                               |
| `pcq_dst_address6_mask` | No       | `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                                               |

## remove_queue_type

**Remove Queue Type** · Risk: **destructive**

Permanently deletes a named queue discipline (`/queue type remove [find name=...]`). Will fail if the type is still referenced by an active queue tree or simple queue — remove those references first. Built-in types (e.g. 'default', 'default-small') cannot be removed. Returns a success or error message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_queue_tree

**Create Queue Tree Entry** · Risk: **write**

Creates a hierarchical bandwidth-shaping node (`/queue tree add`) attached to a `parent` interface or another queue tree entry — the HTB-style tree for multi-level QoS. Use this when you need nested queues with shared bandwidth pools and packet-mark-based classification (marks produced by mangle tools). `max_limit` caps peak throughput (e.g. '10M', '512k', '1G'); `limit_at` guarantees minimum bandwidth; `priority` sets preemption order (1 highest, 8 lowest); `queue` names the qdisc from `create_queue_type`. For flat per-IP/CIDR rate limiting without a hierarchy use `create_simple_queue` instead. Returns the created entry's detail.

| Parameter         | Required | Definition                                                                                                                                                           |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `name`            | Yes      | `{"type":"string"}`                                                                                                                                                  |
| `parent`          | Yes      | Interface name e.g. "ether1" or parent queue name `{"type":"string"}`                                                                                                |
| `queue`           | No       | `{"type":"string"}`                                                                                                                                                  |
| `packet_mark`     | No       | `{"type":"string"}`                                                                                                                                                  |
| `max_limit`       | No       | Bandwidth e.g. "10M", "512k", "1G" `{"type":"string"}`                                                                                                               |
| `limit_at`        | No       | Bandwidth e.g. "10M", "512k", "1G" `{"type":"string"}`                                                                                                               |
| `burst_limit`     | No       | Bandwidth e.g. "10M", "512k", "1G" `{"type":"string"}`                                                                                                               |
| `burst_threshold` | No       | Bandwidth e.g. "10M", "512k", "1G" `{"type":"string"}`                                                                                                               |
| `burst_time`      | No       | Duration e.g. "8s" `{"type":"string"}`                                                                                                                               |
| `bucket_size`     | No       | `{"type":"string"}`                                                                                                                                                  |
| `priority`        | No       | 1 (highest) – 8 (lowest) `{"type":"integer","minimum":1,"maximum":8}`                                                                                                |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_queue_trees

**List Queue Tree Entries** · Risk: **read**

Lists all hierarchical queue tree nodes (`/queue tree print`) on the device. Supports filtering by `name_filter` (substring match), `parent_filter` (exact interface or parent queue name), `disabled_only`, and `invalid_only`. Use stats=true for live rate, bytes and drops. Returns the shaping hierarchy by default; use `get_queue_tree` for full detail on one node. For flat per-target rate-limiting queues use `list_simple_queues`.

| Parameter       | Required | Definition                                                                                        |
| --------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `stats`         | No       | Read live rate, byte, packet and drop counters with /queue tree print stats. `{"type":"boolean"}` |
| `name_filter`   | No       | `{"type":"string"}`                                                                               |
| `parent_filter` | No       | `{"type":"string"}`                                                                               |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}`                                                              |
| `invalid_only`  | No       | `{"default":false,"type":"boolean"}`                                                              |

## get_queue_tree

**Get Queue Tree Entry Detail** · Risk: **read**

Retrieves full detail for a single queue tree node (`/queue tree print detail where name=...`). Use stats=true for live rate, bytes and drops. Returns all attributes by default including bandwidth limits, parent, packet-mark, priority, qdisc reference, and enabled state, or a not-found message. Use `list_queue_trees` to discover names and `update_queue_tree` to modify. For simple per-target queues use `get_simple_queue`.

| Parameter | Required | Definition                                                                                        |
| --------- | -------- | ------------------------------------------------------------------------------------------------- |
| `name`    | Yes      | `{"type":"string"}`                                                                               |
| `stats`   | No       | Read live rate, byte, packet and drop counters with /queue tree print stats. `{"type":"boolean"}` |

## update_queue_tree

**Update Queue Tree Entry** · Risk: **write-idempotent**

Modifies an existing queue tree node (`/queue tree set [find name=...]`). Accepts `new_name`, `parent`, `queue` (qdisc reference from `create_queue_type`), `packet_mark`, bandwidth params (`max_limit`, `limit_at`, `burst_limit`, `burst_threshold` as RouterOS rate strings e.g. '10M', '512k', '1G'; `burst_time` e.g. '8s'), `priority` (1 highest – 8 lowest), `comment`, and `disabled`. Returns updated detail; if no parameters are specified returns 'No updates specified.' Use `get_queue_tree` to confirm current state before updating. For simple per-target queues use `update_simple_queue`.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unset`           | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`            | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `parent`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `queue`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `packet_mark`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `max_limit`       | No       | Bandwidth e.g. "10M", "512k" `{"type":"string"}`                                                                                                                                                                                                             |
| `limit_at`        | No       | Bandwidth e.g. "10M", "512k" `{"type":"string"}`                                                                                                                                                                                                             |
| `burst_limit`     | No       | Bandwidth e.g. "10M", "512k" `{"type":"string"}`                                                                                                                                                                                                             |
| `burst_threshold` | No       | Bandwidth e.g. "10M", "512k" `{"type":"string"}`                                                                                                                                                                                                             |
| `burst_time`      | No       | Duration e.g. "8s" `{"type":"string"}`                                                                                                                                                                                                                       |
| `bucket_size`     | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `priority`        | No       | 1 (highest) – 8 (lowest) `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                                                                                        |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_queue_tree

**Remove Queue Tree Entry** · Risk: **destructive**

Permanently deletes a queue tree node (`/queue tree remove [find name=...]`). Child nodes that reference this entry as their `parent` will become invalid — remove or reparent them first. Returns a success or error message. Use `list_queue_trees` to identify the name. For simple per-target queues use `remove_simple_queue`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## enable_queue_tree

**Enable Queue Tree Entry** · Risk: **write-idempotent**

Re-activates a disabled queue tree node (`/queue tree set [find name=...] disabled=no`). Restores the node's bandwidth-shaping rules in the hierarchy without modifying any other parameters. Returns the updated detail. To deactivate use `disable_queue_tree`. For simple per-target queues use `enable_simple_queue`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_queue_tree

**Disable Queue Tree Entry** · Risk: **write-idempotent**

Deactivates a queue tree node without removing it (`/queue tree set [find name=...] disabled=yes`). Suspends that node's bandwidth constraints while preserving its configuration; re-activate with `enable_queue_tree`. Returns the updated detail. For simple per-target queues use `disable_simple_queue`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_simple_queue

**Create Simple Queue** · Risk: **write**

Creates a flat per-target rate-limiting entry (`/queue simple add`) that shapes traffic for a specific IP address, CIDR subnet, or interface — the quickest way to cap upload/download bandwidth without building a queue tree hierarchy. `target` is the IP/CIDR or interface (e.g. '192.168.1.0/24', 'ether1'); `max_limit` caps bandwidth as 'UL/DL' or a single value (e.g. '10M/10M', '5M'); `limit_at` guarantees minimum bandwidth; `burst_limit`, `burst_threshold`, `burst_time` (e.g. '8s') allow short-term speed above `max_limit`; `queue` names the qdisc from `create_queue_type`. For packet-mark-based multi-level shaping use `create_queue_tree` instead. Returns the created entry's detail.

| Parameter               | Required | Definition                                                                                                                                                           |
| ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `total_max_limit`       | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_limit_at`        | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_priority`        | No       | `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                         |
| `total_burst_limit`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_burst_time`      | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_burst_threshold` | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `total_bucket_size`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `place_before`          | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                       |
| `name`                  | Yes      | `{"type":"string"}`                                                                                                                                                  |
| `target`                | Yes      | IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1" `{"type":"string"}`                                                                                           |
| `dst`                   | No       | `{"type":"string"}`                                                                                                                                                  |
| `max_limit`             | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                    |
| `limit_at`              | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                    |
| `burst_limit`           | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                    |
| `burst_threshold`       | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                    |
| `burst_time`            | No       | Upload/download durations, e.g. 8s/12s. A single time applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                          |
| `bucket_size`           | No       | `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                 |
| `queue`                 | No       | Upload/download queue types. A single name applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                     |
| `parent`                | No       | `{"type":"string"}`                                                                                                                                                  |
| `priority`              | No       | Upload/download priority, e.g. 1/4. One priority applies to both directions (1 highest, 8 lowest). `{"type":"string","pattern":"^[1-8](?:\\/[1-8])?$"}`              |
| `packet_marks`          | No       | `{"type":"string"}`                                                                                                                                                  |
| `time`                  | No       | Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat" `{"type":"string"}`                                                                                        |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_simple_queues

**List Simple Queues** · Risk: **read**

Lists all per-target rate-limiting entries (`/queue simple print`) on the device. Supports filtering by `name_filter` (substring match), `target_filter` (substring match on IP/interface), `disabled_only`, and `invalid_only`. Returns all matching simple queue entries. Use `get_simple_queue` for full detail on a single entry. For the hierarchical shaping tree use `list_queue_trees`.

| Parameter       | Required | Definition                           |
| --------------- | -------- | ------------------------------------ |
| `name_filter`   | No       | `{"type":"string"}`                  |
| `target_filter` | No       | `{"type":"string"}`                  |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}` |
| `invalid_only`  | No       | `{"default":false,"type":"boolean"}` |

## get_simple_queue

**Get Simple Queue Detail** · Risk: **read**

Retrieves full detail for a single simple queue entry (`/queue simple print detail where name=...`). Returns target, bandwidth limits, burst parameters, qdisc reference, and enabled state, or a not-found message. Use `list_simple_queues` to discover names. For hierarchical queue nodes use `get_queue_tree`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_simple_queue

**Update Simple Queue** · Risk: **write-idempotent**

Modifies an existing per-target rate-limiting entry (`/queue simple set [find name=...]`). Accepts `new_name`, `target` (IP/CIDR or interface e.g. '192.168.1.0/24', 'ether1'), `dst`, bandwidth params (`max_limit`, `limit_at`, `burst_limit`, `burst_threshold` as 'UL/DL' or single value e.g. '10M/10M', '5M'; `burst_time` e.g. '8s'), `queue` (qdisc reference), `parent`, `priority` (1 highest – 8 lowest), `packet_marks`, `comment`, and `disabled`. Returns updated detail; if no parameters are provided returns 'No updates specified.' Use `get_simple_queue` to confirm current state first. For hierarchical queue nodes use `update_queue_tree`.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `total_max_limit`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_limit_at`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_priority`        | No       | `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                                                                                                                 |
| `total_burst_limit`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_burst_time`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_burst_threshold` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `total_bucket_size`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `unset`                 | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                  | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `target`                | No       | IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1" `{"type":"string"}`                                                                                                                                                                                   |
| `dst`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `max_limit`             | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                            |
| `limit_at`              | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                            |
| `burst_limit`           | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                            |
| `burst_threshold`       | No       | Upload/download bandwidth, e.g. 2M/10M. One rate applies to both directions. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                            |
| `burst_time`            | No       | Upload/download durations, e.g. 8s/12s. A single time applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                                  |
| `bucket_size`           | No       | `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                                                                                                         |
| `queue`                 | No       | Upload/download queue types. A single name applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                                             |
| `parent`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `priority`              | No       | Upload/download priority, e.g. 1/4. One priority applies to both directions (1 highest, 8 lowest). `{"type":"string","pattern":"^[1-8](?:\\/[1-8])?$"}`                                                                                                      |
| `packet_marks`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `time`                  | No       | Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat" `{"type":"string"}`                                                                                                                                                                                |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_simple_queue

**Remove Simple Queue** · Risk: **destructive**

Permanently deletes a simple queue entry (`/queue simple remove [find name=...]`). Removes the per-target rate limit for that IP/CIDR or interface. Returns a success or error message. Use `list_simple_queues` to identify the name. For hierarchical queue nodes use `remove_queue_tree`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## enable_simple_queue

**Enable Simple Queue** · Risk: **write-idempotent**

Re-activates a disabled simple queue entry (`/queue simple set [find name=...] disabled=no`). Restores the per-target bandwidth shaping without altering any other parameters. Returns the updated detail. To deactivate use `disable_simple_queue`. For hierarchical queue nodes use `enable_queue_tree`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_simple_queue

**Disable Simple Queue** · Risk: **write-idempotent**

Deactivates a simple queue entry without removing it (`/queue simple set [find name=...] disabled=yes`). Suspends the per-target rate limit while preserving its configuration; re-activate with `enable_simple_queue`. Returns the updated detail. For hierarchical queue nodes use `disable_queue_tree`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
