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

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                         |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                               |
| `name`                  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                  |
| `kind`                  | No       | Defaults to cake. Copies inherit the source kind. `{"type":"string","enum":["codel","cake","fq-codel","sfq","red","pcq","pfifo","bfifo","mq-pfifo","none"]}`                                                                                                                       |
| `pfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `bfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1000,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                             |
| `sfq_perturb`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `sfq_allot`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":32767},{"type":"string"}]}`                                                                                                                                                                                                     |
| `red_limit`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `red_min_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `red_max_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `red_burst`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `red_avg_packet`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string"}]}`                                                                                                                                                                                                     |
| `mq_pfifo_limit`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `codel_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `fq_codel_limit`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `fq_codel_quantum`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `fq_codel_flows`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                |
| `pcq_limit`             | No       | PCQ size in KiB. 50, 50K and 50KiB all send 50 KiB. `{"anyOf":[{"type":"integer","exclusiveMinimum":0,"maximum":4294967295},{"type":"string","maxLength":64,"pattern":"^(?:0x[\\da-fA-F]+\|\\d+(?:[kK](?:iB)?)?)$"}]}`                                                             |
| `pcq_total_limit`       | No       | PCQ size in KiB. 50, 50K and 50KiB all send 50 KiB. `{"anyOf":[{"type":"integer","exclusiveMinimum":0,"maximum":4294967295},{"type":"string","maxLength":64,"pattern":"^(?:0x[\\da-fA-F]+\|\\d+(?:[kK](?:iB)?)?)$"}]}`                                                             |
| `cake_rtt_scheme`       | No       | `{"type":"string","enum":["none","datacentre","lan","metro","regional","internet","oceanic","satellite","interplanetary"]}`                                                                                                                                                        |
| `codel_ce_threshold`    | No       | Use 0..4294967294 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `codel_ecn`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                               |
| `codel_interval`        | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `codel_target`          | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `fq_codel_ce_threshold` | No       | Use 0..4294967294 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `fq_codel_ecn`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                               |
| `fq_codel_memlimit`     | No       | Whole bytes or binary units such as 1536KiB or 1.5MiB. Maximum 4294967295 bytes. `{"type":"string"}`                                                                                                                                                                               |
| `cake_flowmode`         | No       | `{"type":"string","enum":["hosts","flows","flowblind","srchost","dsthost","triple-isolate","dual-srchost","dual-dsthost","host","flow","none"]}`                                                                                                                                   |
| `cake_nat`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                               |
| `cake_overhead`         | No       | `{"type":"integer","minimum":-64,"maximum":256}`                                                                                                                                                                                                                                   |
| `cake_mpu`              | No       | `{"type":"integer","minimum":0,"maximum":256}`                                                                                                                                                                                                                                     |
| `cake_diffserv`         | No       | `{"type":"string","enum":["precedence","besteffort","diffserv3","diffserv4","diffserv8"]}`                                                                                                                                                                                         |
| `cake_ack_filter`       | No       | `{"type":"string","enum":["filter","aggressive","none"]}`                                                                                                                                                                                                                          |
| `cake_rtt`              | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `cake_wash`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                               |
| `cake_overhead_scheme`  | No       | Comma-separated values from bridged-llcsnap, bridged-ptm, bridged-vcmux, conservative, docsis, ether-vlan, ethernet, ipoa-llcsnap, ipoa-vcmux, pppoa-llc, pppoa-vcmux, pppoe-llcsnap, pppoe-ptm, pppoe-vcmux, raw, via-ethernet. Use an empty string to clear. `{"type":"string"}` |
| `cake_bandwidth`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                  |
| `cake_atm`              | No       | Link-layer ATM/PTM compensation `{"type":"string","enum":["none","atm","ptm"]}`                                                                                                                                                                                                    |
| `cake_autorate_ingress` | No       | Automatic ingress rate estimation `{"type":"boolean"}`                                                                                                                                                                                                                             |
| `cake_memlimit`         | No       | Whole bytes or binary units such as 1536KiB or 1.5MiB. Maximum 4294967295 bytes. `{"type":"string"}`                                                                                                                                                                               |
| `pcq_rate`              | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                           |
| `pcq_classifier`        | No       | Comma-separated values from src-address, dst-address, src-port, dst-port. Use an empty string to clear. `{"type":"string"}`                                                                                                                                                        |
| `pcq_burst_rate`        | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                           |
| `pcq_burst_threshold`   | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                           |
| `pcq_burst_time`        | No       | Use 1..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                   |
| `pcq_src_address_mask`  | No       | IPv4 src classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                 |
| `pcq_dst_address_mask`  | No       | IPv4 dst classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                 |
| `pcq_src_address6_mask` | No       | IPv6 src classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                               |
| `pcq_dst_address6_mask` | No       | IPv6 dst classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                               |
| `fq_codel_target`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |
| `fq_codel_interval`     | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                              |

## list_queue_types

**List Queue Types (Qdiscs)** · Risk: **read**

Lists all queue disciplines (`/queue type print`) configured on the device. Use `name_filter` (substring match) or `kind_filter` (exact kind) to narrow results. Returns all built-in and custom queue type entries. Use `get_queue_type` for full detail on a single entry. To list scheduling hierarchies use `list_queue_trees`; to list per-target rate limits use `list_simple_queues`.

| Parameter     | Required | Definition                                                                                                                                                                                   |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name_filter` | No       | `{"type":"string"}`                                                                                                                                                                          |
| `kind_filter` | No       | `{"type":"string","enum":["codel","cake","fq-codel","sfq","red","pcq","pfifo","bfifo","mq-pfifo","none"]}`                                                                                   |
| `exact_name`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `default`     | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `print_mode`  | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                   |
| `show_ids`    | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                                                                                            |

## get_queue_type

**Get Queue Type Detail** · Risk: **read**

Retrieves full detail for a single queue discipline (`/queue type print detail where name=...`). Resolves the `name` referenced in `create_queue_tree` or `create_simple_queue` via the `queue` field. Returns all parameters of that type, or a not-found message. Use `list_queue_types` to discover available names.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_queue_type

**Update Queue Type Settings** · Risk: **write-idempotent**

Modifies one queue discipline by stable ID after resolving its current name. Supports renaming (`new_name`) and changing CoDel, FQ-CoDel, SFQ, FIFO, RED, CAKE or PCQ parameters (cake_flowmode, cake_nat, cake_overhead, pcq_rate, pcq_classifier, etc.). Use kind to switch the algorithm in place. This affects all queues using this type and can reset algorithm-specific parameters. Returns updated detail; if no parameters are provided returns 'No updates specified.' Use `get_queue_type` to confirm current values first.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                               |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                        |
| `new_name`              | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                                                     |
| `kind`                  | No       | `{"type":"string","enum":["codel","cake","fq-codel","sfq","red","pcq","pfifo","bfifo","mq-pfifo","none"]}`                                                                                                                                                                               |
| `pfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `bfifo_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":1000,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                   |
| `sfq_perturb`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `sfq_allot`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":32767},{"type":"string"}]}`                                                                                                                                                                                                           |
| `red_limit`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `red_min_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `red_max_threshold`     | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `red_burst`             | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `red_avg_packet`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string"}]}`                                                                                                                                                                                                           |
| `mq_pfifo_limit`        | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `codel_limit`           | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `fq_codel_limit`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `fq_codel_quantum`      | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `fq_codel_flows`        | No       | `{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string"}]}`                                                                                                                                                                                                      |
| `pcq_limit`             | No       | PCQ size in KiB. 50, 50K and 50KiB all send 50 KiB. `{"anyOf":[{"type":"integer","exclusiveMinimum":0,"maximum":4294967295},{"type":"string","maxLength":64,"pattern":"^(?:0x[\\da-fA-F]+\|\\d+(?:[kK](?:iB)?)?)$"}]}`                                                                   |
| `pcq_total_limit`       | No       | PCQ size in KiB. 50, 50K and 50KiB all send 50 KiB. `{"anyOf":[{"type":"integer","exclusiveMinimum":0,"maximum":4294967295},{"type":"string","maxLength":64,"pattern":"^(?:0x[\\da-fA-F]+\|\\d+(?:[kK](?:iB)?)?)$"}]}`                                                                   |
| `cake_rtt_scheme`       | No       | `{"type":"string","enum":["none","datacentre","lan","metro","regional","internet","oceanic","satellite","interplanetary"]}`                                                                                                                                                              |
| `codel_ce_threshold`    | No       | Use 0..4294967294 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `codel_ecn`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `codel_interval`        | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `codel_target`          | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `fq_codel_ce_threshold` | No       | Use 0..4294967294 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `fq_codel_ecn`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `fq_codel_memlimit`     | No       | Whole bytes or binary units such as 1536KiB or 1.5MiB. Maximum 4294967295 bytes. `{"type":"string"}`                                                                                                                                                                                     |
| `cake_flowmode`         | No       | `{"type":"string","enum":["hosts","flows","flowblind","srchost","dsthost","triple-isolate","dual-srchost","dual-dsthost","host","flow","none"]}`                                                                                                                                         |
| `cake_nat`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `cake_overhead`         | No       | `{"type":"integer","minimum":-64,"maximum":256}`                                                                                                                                                                                                                                         |
| `cake_mpu`              | No       | `{"type":"integer","minimum":0,"maximum":256}`                                                                                                                                                                                                                                           |
| `cake_diffserv`         | No       | `{"type":"string","enum":["precedence","besteffort","diffserv3","diffserv4","diffserv8"]}`                                                                                                                                                                                               |
| `cake_ack_filter`       | No       | `{"type":"string","enum":["filter","aggressive","none"]}`                                                                                                                                                                                                                                |
| `cake_rtt`              | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `cake_wash`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `cake_overhead_scheme`  | No       | Comma-separated values from bridged-llcsnap, bridged-ptm, bridged-vcmux, conservative, docsis, ether-vlan, ethernet, ipoa-llcsnap, ipoa-vcmux, pppoa-llc, pppoa-vcmux, pppoe-llcsnap, pppoe-ptm, pppoe-vcmux, raw, via-ethernet. Use an empty string to clear. `{"type":"string"}`       |
| `cake_bandwidth`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                        |
| `cake_atm`              | No       | Link-layer ATM/PTM compensation `{"type":"string","enum":["none","atm","ptm"]}`                                                                                                                                                                                                          |
| `cake_autorate_ingress` | No       | Automatic ingress rate estimation `{"type":"boolean"}`                                                                                                                                                                                                                                   |
| `cake_memlimit`         | No       | Whole bytes or binary units such as 1536KiB or 1.5MiB. Maximum 4294967295 bytes. `{"type":"string"}`                                                                                                                                                                                     |
| `pcq_rate`              | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                 |
| `pcq_classifier`        | No       | Comma-separated values from src-address, dst-address, src-port, dst-port. Use an empty string to clear. `{"type":"string"}`                                                                                                                                                              |
| `pcq_burst_rate`        | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                 |
| `pcq_burst_threshold`   | No       | Whole bits per second through 4294967295. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                 |
| `pcq_burst_time`        | No       | Use 1..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                         |
| `pcq_src_address_mask`  | No       | IPv4 src classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                       |
| `pcq_dst_address_mask`  | No       | IPv4 dst classifier mask bits (0-32) `{"type":"integer","minimum":0,"maximum":32}`                                                                                                                                                                                                       |
| `pcq_src_address6_mask` | No       | IPv6 src classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                                     |
| `pcq_dst_address6_mask` | No       | IPv6 dst classifier mask bits (0-128) `{"type":"integer","minimum":0,"maximum":128}`                                                                                                                                                                                                     |
| `fq_codel_target`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `fq_codel_interval`     | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                    |
| `unset`                 | No       | Clear specific fields using their RouterOS syntax. Supported fields: cake_rtt_scheme, cake_overhead_scheme, pcq_classifier, codel_ce_threshold, fq_codel_ce_threshold, cake_memlimit, cake_autorate_ingress. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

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
| `max_limit`       | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                    |
| `limit_at`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                    |
| `burst_limit`     | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                    |
| `burst_threshold` | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                    |
| `burst_time`      | No       | Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                     |
| `bucket_size`     | No       | Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^(?:\\d+(?:\\.\\d{0,3}0*)?\|\\.\\d{1,3}0*)$"}`                                  |
| `copy_from`       | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `name`            | Yes      | `{"type":"string"}`                                                                                                                                                  |
| `parent`          | Yes      | Interface name e.g. "ether1" or parent queue name `{"type":"string"}`                                                                                                |
| `queue`           | No       | `{"type":"string"}`                                                                                                                                                  |
| `packet_mark`     | No       | `{"type":"string"}`                                                                                                                                                  |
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

| Parameter         | Required | Definition                                                                                                                                                                                                       |
| ----------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `max_limit`       | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                |
| `limit_at`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                |
| `burst_limit`     | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                |
| `burst_threshold` | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                |
| `burst_time`      | No       | Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                 |
| `bucket_size`     | No       | Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^(?:\\d+(?:\\.\\d{0,3}0*)?\|\\.\\d{1,3}0*)$"}`                                                                              |
| `unset`           | No       | Clear specific fields using their RouterOS syntax. Supported fields: comment, packet_mark, burst_limit, burst_threshold, burst_time. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`            | Yes      | `{"type":"string"}`                                                                                                                                                                                              |
| `new_name`        | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`             |
| `parent`          | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `queue`           | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `packet_mark`     | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `priority`        | No       | 1 (highest) – 8 (lowest) `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                                            |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                                                             |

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

| Parameter               | Required | Definition                                                                                                                                                                                |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `max_limit`             | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}` |
| `limit_at`              | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}` |
| `burst_limit`           | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}` |
| `burst_threshold`       | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}` |
| `burst_time`            | No       | Upload/download pair or one value for both directions. Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                  |
| `bucket_size`           | No       | Upload/download pair or one value for both directions. Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                       |
| `total_max_limit`       | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                         |
| `total_limit_at`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                         |
| `total_burst_limit`     | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                         |
| `total_burst_threshold` | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                         |
| `total_burst_time`      | No       | Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                          |
| `total_bucket_size`     | No       | Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^(?:\\d+(?:\\.\\d{0,3}0*)?\|\\.\\d{1,3}0*)$"}`                                                       |
| `total_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                         |
| `total_priority`        | No       | `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                                              |
| `copy_from`             | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                      |
| `place_before`          | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                            |
| `name`                  | Yes      | `{"type":"string"}`                                                                                                                                                                       |
| `target`                | Yes      | IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1" `{"type":"string"}`                                                                                                                |
| `dst`                   | No       | `{"type":"string"}`                                                                                                                                                                       |
| `queue`                 | No       | Upload/download queue types. A single name applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                          |
| `parent`                | No       | `{"type":"string"}`                                                                                                                                                                       |
| `priority`              | No       | Upload/download priority, e.g. 1/4. One priority applies to both directions (1 highest, 8 lowest). `{"type":"string","pattern":"^[1-8](?:\\/[1-8])?$"}`                                   |
| `packet_marks`          | No       | `{"type":"string"}`                                                                                                                                                                       |
| `time`                  | No       | Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat" `{"type":"string"}`                                                                                                             |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                       |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                      |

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

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `max_limit`             | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                        |
| `limit_at`              | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                        |
| `burst_limit`           | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                        |
| `burst_threshold`       | No       | Upload/download pair or one value for both directions. Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                        |
| `burst_time`            | No       | Upload/download pair or one value for both directions. Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                         |
| `bucket_size`           | No       | Upload/download pair or one value for both directions. Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                              |
| `total_max_limit`       | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                |
| `total_limit_at`        | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                |
| `total_burst_limit`     | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                |
| `total_burst_threshold` | No       | Whole bits per second through 9223372036854775807. Use e.g. 512k, 2.5M or 1G. `{"type":"string"}`                                                                                                                                                                                                |
| `total_burst_time`      | No       | Use 0..4294967295 whole seconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                                                                 |
| `total_bucket_size`     | No       | Token bucket multiplier from 0 to 10 in steps of 0.001. `{"type":"string","pattern":"^(?:\\d+(?:\\.\\d{0,3}0*)?\|\\.\\d{1,3}0*)$"}`                                                                                                                                                              |
| `total_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                |
| `total_priority`        | No       | `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                                                                                                                                                     |
| `unset`                 | No       | Clear specific fields using their RouterOS syntax. Supported fields: comment, packet_marks, dst, target, time, burst_limit, burst_threshold, burst_time, total_burst_limit, total_burst_threshold, total_burst_time. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                  | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                              |
| `new_name`              | No       | Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                                                             |
| `target`                | No       | IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1" `{"type":"string"}`                                                                                                                                                                                                                       |
| `dst`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                              |
| `queue`                 | No       | Upload/download queue types. A single name applies to both. `{"type":"string","pattern":"^[^/]+(?:\\/[^/]+)?$"}`                                                                                                                                                                                 |
| `parent`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                              |
| `priority`              | No       | Upload/download priority, e.g. 1/4. One priority applies to both directions (1 highest, 8 lowest). `{"type":"string","pattern":"^[1-8](?:\\/[1-8])?$"}`                                                                                                                                          |
| `packet_marks`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                              |
| `time`                  | No       | Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat" `{"type":"string"}`                                                                                                                                                                                                                    |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                              |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                             |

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
