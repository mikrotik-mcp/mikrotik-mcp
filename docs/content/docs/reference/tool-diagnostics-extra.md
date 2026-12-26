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

**ICMP Ping-Speed Throughput Estimator** · Risk: **read**

Estimates round-trip throughput to a remote IP using ICMP echo bursts (`/tool ping-speed ... duration=`).

| Parameter  | Required | Definition                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------- |
| `address`  | Yes      | Target IPv4/IPv6 address `{"type":"string"}`                                      |
| `duration` | No       | Test duration, e.g. '5s' `{"default":"5s","type":"string"}`                       |
| `size`     | No       | First ICMP packet size in bytes `{"type":"integer","minimum":28,"maximum":65500}` |
| `interval` | No       | `{"type":"string"}`                                                               |
| `vrf`      | No       | `{"type":"string"}`                                                               |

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
