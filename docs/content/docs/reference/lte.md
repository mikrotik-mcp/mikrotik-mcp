---
title: "LTE / 5G Cellular"
description: "Cellular LTE/5G modems, live signal monitoring, and APN profiles (`/interface lte`)."
---

## Tools

- [List LTE / 5G Interfaces](#list_lte_interfaces)
- [Monitor LTE / 5G Signal & Modem Info](#monitor_lte_interface)
- [Update LTE / 5G Interface](#update_lte_interface)
- [List LTE APN Profiles](#list_lte_apn_profiles)
- [Create LTE APN Profile](#create_lte_apn_profile)
- [Remove LTE APN Profile](#remove_lte_apn_profile)

## list_lte_interfaces

**List LTE / 5G Interfaces** · Risk: **read**

Lists cellular LTE/5G modem interfaces (`/interface lte print detail`) — APN profile, network-mode, band, SIM slot, and running state.

| Parameter     | Required | Definition          |
| ------------- | -------- | ------------------- |
| `name_filter` | No       | `{"type":"string"}` |

## monitor_lte_interface

**Monitor LTE / 5G Signal & Modem Info** · Risk: **read**

Reads live cellular metrics (`/interface lte monitor ... once`) — RSRP, RSRQ, SINR, RSSI, CQI, primary/CA bands, cell-id, operator PLMN, IMEI, IMSI, and registration status.

| Parameter | Required | Definition                                                           |
| --------- | -------- | -------------------------------------------------------------------- |
| `name`    | Yes      | LTE interface name, e.g. 'lte1' `{"default":"lte1","type":"string"}` |

## update_lte_interface

**Update LTE / 5G Interface** · Risk: **write-idempotent**

Updates an LTE/5G interface (`/interface lte set [find name=...]`) — APN profile, network-mode (3g/lte/5g), band lock, PIN, allow-roaming, MTU, or disabled state. Supports `unset`.

| Parameter       | Required | Definition                                                                                                                                                                                                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`          | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `apn_profiles`  | No       | APN profile name `{"type":"string"}`                                                                                                                                                                                                                         |
| `network_mode`  | No       | Comma-separated modes: gsm,3g,lte,5g `{"type":"string"}`                                                                                                                                                                                                     |
| `band`          | No       | Comma-separated LTE bands to lock, e.g. '3,7,20' `{"type":"string"}`                                                                                                                                                                                         |
| `pin`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `allow_roaming` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `mtu`           | No       | `{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991}`                                                                                                                                                                                  |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`         | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## list_lte_apn_profiles

**List LTE APN Profiles** · Risk: **read**

Lists cellular APN profiles (`/interface lte apn print detail`).

No tool-specific parameters.

## create_lte_apn_profile

**Create LTE APN Profile** · Risk: **write**

Creates an LTE APN profile (`/interface lte apn add`) with APN name, authentication, IP type (ipv4/ipv6/ipv4-ipv6), default route, and passthrough options.

| Parameter                | Required | Definition                                                                  |
| ------------------------ | -------- | --------------------------------------------------------------------------- |
| `name`                   | Yes      | Profile name `{"type":"string"}`                                            |
| `apn`                    | Yes      | Carrier APN string, e.g. 'internet' `{"type":"string"}`                     |
| `authentication`         | No       | `{"type":"string","enum":["none","pap","chap"]}`                            |
| `user`                   | No       | `{"type":"string"}`                                                         |
| `password`               | No       | `{"type":"string"}`                                                         |
| `ip_type`                | No       | `{"type":"string","enum":["auto","ipv4","ipv6","ipv4-ipv6"]}`               |
| `add_default_route`      | Yes      | `{"default":true,"type":"boolean"}`                                         |
| `default_route_distance` | No       | `{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991}` |
| `use_peer_dns`           | Yes      | `{"default":true,"type":"boolean"}`                                         |
| `passthrough_interface`  | No       | `{"type":"string"}`                                                         |
| `comment`                | No       | `{"type":"string"}`                                                         |

## remove_lte_apn_profile

**Remove LTE APN Profile** · Risk: **destructive**

Deletes an LTE APN profile (`/interface lte apn remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |
