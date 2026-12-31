---
title: "Speed Test"
description: "Latency/throughput test to another RouterOS (`/tool speed-test`)."
---

## Tools

- [Run RouterOS Speed Test](#speed_test)

## speed_test

**Run RouterOS Speed Test** · Risk: **write**

Test latency, jitter and TCP/UDP throughput in both directions between authorized RouterOS peers. This can saturate the link and consume CPU. Each of five phases runs for duration seconds, plus pauses. Use once or sample_duration for an early sample. Check status before interpreting results.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proplist`              | No       | Return only these reply columns. Some fields exist only on errors or successful replies. `{"minItems":1,"maxItems":9,"type":"array","items":{"type":"string","enum":["status","time-remaining","ping-min-avg-max","jitter-min-avg-max","loss","tcp-download","tcp-upload","udp-download","udp-upload"]}}` |
| `without_paging`        | No       | Disable console paging. `{"type":"boolean"}`                                                                                                                                                                                                                                                              |
| `as_value`              | No       | Return inline JSON on routers with :serialize support. A single row is an object, multiple rows form an array. `{"type":"boolean"}`                                                                                                                                                                       |
| `once`                  | No       | Take one early sample. It may show connection setup or zero rates. `{"type":"boolean"}`                                                                                                                                                                                                                   |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                                      |
| `address`               | Yes      | Authorized RouterOS bandwidth server. Include %interface for link-local IPv6, for example fe80::1%ether2. `{"type":"string","minLength":1,"maxLength":320,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                     |
| `duration`              | No       | Seconds per phase (RouterOS test-duration). `{"default":10,"type":"integer","minimum":5,"maximum":60}`                                                                                                                                                                                                    |
| `sample_duration`       | No       | Optional overall observation limit (RouterOS duration), 20ms to 5m. May end before all phases finish. `{"type":"string","maxLength":32}`                                                                                                                                                                  |
| `interval`              | No       | Reporting interval from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                                   |
| `connection_count`      | No       | Parallel TCP connections. RouterOS defaults to 20 or the CPU count if higher. `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                              |
| `user`                  | No       | Username for the target device `{"type":"string","minLength":1}`                                                                                                                                                                                                                                          |
| `password`              | No       | Password for the target device `{"type":"string"}`                                                                                                                                                                                                                                                        |
