---
title: "Diagnostics Extra"
description: "MAC scan, ICMP ping-speed, RFC 2136 DNS update, and serial sigwatch (`/tool mac-scan|ping-speed|dns-update|sigwatch`)."
---

## Tools

- [Layer-2 MAC Scan](#mac_scan)
- [ICMP Ping-Speed Throughput Estimator](#ping_speed)
- [Send RFC 2136 Dynamic DNS Update](#dns_update)
- [List Serial Signal Watch Entries](#list_sigwatch)
- [Add Serial Signal Watch Entry](#add_sigwatch)
- [Remove Serial Signal Watch Entry](#remove_sigwatch)

## mac_scan

**Layer-2 MAC Scan** · Risk: **write**

Scans an Ethernet/bridge interface for active Layer-2 MAC addresses (`/tool mac-scan ... duration=`) and reports discovered MACs, optional IPv4 addresses, and hostnames.

| Parameter   | Required | Definition                                                            |
| ----------- | -------- | --------------------------------------------------------------------- |
| `interface` | Yes      | Interface to scan, e.g. 'bridge' or 'ether2' `{"type":"string"}`      |
| `duration`  | No       | Scan duration, e.g. '5s' (max 30s) `{"default":"5s","type":"string"}` |

## ping_speed

**ICMP Ping-Speed Throughput Estimator** · Risk: **write**

Estimate throughput to one authorized IPv4 host with a short ICMP measurement. Generates traffic and requires device-mode support. No VRF selector.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proplist`              | No       | Return only these reply columns. Some fields exist only on errors or successful replies. `{"minItems":1,"maxItems":2,"type":"array","items":{"type":"string","enum":["current","average"]}}`                                                                              |
| `without_paging`        | No       | Disable console paging. `{"type":"boolean"}`                                                                                                                                                                                                                              |
| `as_value`              | No       | Return inline JSON on routers with :serialize support. A single row is an object, multiple rows form an array. `{"type":"boolean"}`                                                                                                                                       |
| `progress_file`         | No       | Private .txt sample on the router. Can end the test at connection setup. Omit for a complete measurement. JSON returns a sample receipt. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `append`                | No       | Append to an existing progress_file. `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `confirm_file`          | No       | Repeat progress_file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                                                      |
| `once`                  | No       | Take one early sample. It may show connection setup or zero rates. `{"type":"boolean"}`                                                                                                                                                                                   |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                      |
| `address`               | Yes      | Authorized IPv4 target `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                       |
| `duration`              | No       | Run length in ms or s, 100ms to 10s `{"default":"5s","type":"string","pattern":"^\\d{1,6}(?:ms\|s)$"}`                                                                                                                                                                    |
| `size`                  | No       | First ICMP packet size in bytes `{"type":"integer","minimum":32,"maximum":64000}`                                                                                                                                                                                         |
| `second_ping_size`      | No       | Second ICMP packet size in bytes `{"type":"integer","minimum":32,"maximum":64000}`                                                                                                                                                                                        |
| `time_between_pings_ms` | No       | Time between the two pings in milliseconds `{"type":"integer","minimum":0,"maximum":500000}`                                                                                                                                                                              |
| `interval`              | No       | Report interval in ms or s, 100ms to 10s `{"type":"string","pattern":"^\\d{1,6}(?:ms\|s)$"}`                                                                                                                                                                              |
| `vrf`                   | No       | Unsupported by ping-speed. Omit this legacy field. `{"type":"string","const":""}`                                                                                                                                                                                         |

## dns_update

**Send RFC 2136 Dynamic DNS Update** · Risk: **write**

Sends an RFC 2136 dynamic DNS update (`/tool dns-update`) to a DNS server (useful for ChangeIP, BIND nsupdate, or custom DDNS zones).

| Parameter    | Required | Definition                                            |
| ------------ | -------- | ----------------------------------------------------- |
| `dns_server` | Yes      | DNS server IP/hostname `{"type":"string"}`            |
| `zone`       | Yes      | DNS zone name, e.g. 'example.com' `{"type":"string"}` |
| `name`       | Yes      | Host record name to update `{"type":"string"}`        |
| `address`    | Yes      | IPv4 address to register `{"type":"string"}`          |
| `ttl`        | No       | Record TTL, e.g. '300' `{"type":"string"}`            |
| `key_name`   | No       | TSIG key name `{"type":"string"}`                     |
| `key`        | No       | TSIG shared secret `{"type":"string"}`                |

## list_sigwatch

**List Serial Signal Watch Entries** · Risk: **read**

Lists serial port signal watch triggers (`/tool sigwatch print detail`).

No tool-specific parameters.

## add_sigwatch

**Add Serial Signal Watch Entry** · Risk: **write**

Adds a serial-port signal watch trigger (`/tool sigwatch add`) that runs a script on pin state change.

| Parameter  | Required | Definition                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------- |
| `name`     | Yes      | `{"type":"string"}`                                                               |
| `port`     | Yes      | Serial port name, e.g. 'serial0' `{"type":"string"}`                              |
| `signal`   | Yes      | RS-232 signal pin `{"type":"string","enum":["dtr","rts","cts","dcd","ri","dsr"]}` |
| `state`    | Yes      | Trigger state `{"type":"string","enum":["on","off"]}`                             |
| `script`   | No       | Script name or body to run on trigger `{"type":"string"}`                         |
| `comment`  | No       | `{"type":"string"}`                                                               |
| `disabled` | No       | `{"default":false,"type":"boolean"}`                                              |

## remove_sigwatch

**Remove Serial Signal Watch Entry** · Risk: **destructive**

Deletes a sigwatch entry (`/tool sigwatch remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
