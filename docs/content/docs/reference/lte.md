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
- [Manage an existing LTE eSIM profile or modem](#manage_lte_esim)
- [Check LTE or serial PPP modem signal, firmware or masked LTE eSIM ID](#inspect_lte_modem)
- [Provision an eSIM profile on one LTE modem](#provision_lte_profile)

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
| `name`    | No       | LTE interface name, e.g. 'lte1' `{"default":"lte1","type":"string"}` |

## update_lte_interface

**Update LTE / 5G Interface** · Risk: **write-idempotent**

Updates an LTE/5G interface (`/interface lte set [find name=...]`) — APN profile, network-mode (3g/lte/5g), band lock, PIN, allow-roaming, MTU, or disabled state. Supports `unset`.

| Parameter       | Required | Definition                                                                                                                                                                                                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `nr_band`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `sms_read`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `operator`      | No       | Operator MCC and MNC, preserving leading zeros `{"type":"string","pattern":"^\\d{5,6}$"}`                                                                                                                                                                    |
| `sms_protocol`  | No       | `{"type":"string","enum":["mbim","at","qmi","auto"]}`                                                                                                                                                                                                        |
| `name`          | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `master`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `apn_profile`   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `apn_profiles`  | No       | APN profile name `{"type":"string"}`                                                                                                                                                                                                                         |
| `network_mode`  | No       | Comma-separated modes: gsm,3g,lte,5g `{"type":"string"}`                                                                                                                                                                                                     |
| `band`          | No       | Comma-separated LTE bands to lock, e.g. '3,7,20' `{"type":"string"}`                                                                                                                                                                                         |
| `pin`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `allow_roaming` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `mtu`           | No       | `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                                            |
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

| Parameter                 | Required | Definition                                                                                                                                                               |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `copy_from`               | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`     |
| `ipv6_interface`          | No       | `{"type":"string","minLength":1}`                                                                                                                                        |
| `use_network_apn`         | No       | `{"type":"boolean"}`                                                                                                                                                     |
| `passthrough_mac`         | No       | `{"anyOf":[{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"},{"type":"string","enum":["static","auto"]}]}` |
| `passthrough_subnet_size` | No       | `{"anyOf":[{"type":"string","const":"auto"},{"type":"integer","minimum":16,"maximum":32}]}`                                                                              |
| `name`                    | Yes      | Profile name `{"type":"string"}`                                                                                                                                         |
| `apn`                     | Yes      | Carrier APN string, e.g. 'internet' `{"type":"string"}`                                                                                                                  |
| `authentication`          | No       | `{"type":"string","enum":["none","pap","chap"]}`                                                                                                                         |
| `user`                    | No       | `{"type":"string"}`                                                                                                                                                      |
| `password`                | No       | `{"type":"string"}`                                                                                                                                                      |
| `ip_type`                 | No       | `{"type":"string","enum":["auto","ipv4","ipv6"]}`                                                                                                                        |
| `add_default_route`       | No       | `{"type":"boolean"}`                                                                                                                                                     |
| `default_route_distance`  | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                           |
| `use_peer_dns`            | No       | `{"type":"boolean"}`                                                                                                                                                     |
| `passthrough_interface`   | No       | `{"type":"string"}`                                                                                                                                                      |
| `comment`                 | No       | `{"type":"string"}`                                                                                                                                                      |

## remove_lte_apn_profile

**Remove LTE APN Profile** · Risk: **destructive**

Deletes an LTE APN profile (`/interface lte apn remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## manage_lte_esim

**Manage an existing LTE eSIM profile or modem** · Risk: **dangerous**

Activate, deactivate, rename or delete one existing profile. Refresh profiles or send pending notifications for one LTE interface. Use profile .id for profile operations and LTE interface .id for modem operations. Changing profiles may disconnect management. force_delete disables a profile before deleting it. This may disconnect the router. Append force-delete to the confirmation for forced deletion. Omit confirm_target to preview.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`         | Yes      | `{"type":"string","enum":["activate","deactivate","delete","set-nickname","refresh-profile-list","send-notifications"]}`                                                          |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `nickname`       | No       | `{"type":"string","minLength":1,"maxLength":64,"pattern":"^[\\p{L}\\p{M}\\p{N} _.-]+$"}`                                                                                          |
| `confirm_target` | No       | `{"type":"string"}`                                                                                                                                                               |
| `confirm_delete` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `force_delete`   | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## inspect_lte_modem

**Check LTE or serial PPP modem signal, firmware or masked LTE eSIM ID** · Risk: **read**

Select a stable interface ID. For /interface ppp-client at-chat use interface_type=ppp-client and an ID from list_serial_ppp. LTE is the default. Choose a metric or the fixed input AT+CSQ (signal) or AT+CGMR (firmware). Only LTE supports eid_suffix, which returns the last four EID digits. Results depend on modem support.

| Parameter        | Required | Definition                                                                                                                |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                         |
| `interface_type` | No       | `{"default":"lte","type":"string","enum":["lte","ppp-client"]}`                                                           |
| `metric`         | No       | `{"type":"string","enum":["signal","firmware","eid_suffix"]}`                                                             |
| `input`          | No       | `{"type":"string","enum":["AT+CSQ","AT+CGMR"]}`                                                                           |
| `wait`           | No       | LTE at-chat only. Wait three seconds (default true), or return on the first modem output with false. `{"type":"boolean"}` |

## provision_lte_profile

**Provision an eSIM profile on one LTE modem** · Risk: **dangerous**

Supply either activation_secret (full carrier code) or sm_dp_plus with matching_id. Codes may be single-use. Activation defaults to off and may disconnect management when enabled. force_confirmation accepts the profile without another prompt. Confirm both choices explicitly. Never retry automatically or put codes in the reason.

| Parameter             | Required | Definition                                                                                                                                                                                                                    |
| --------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                             |
| `activation_secret`   | No       | `{"type":"string","minLength":1,"maxLength":2048}`                                                                                                                                                                            |
| `sm_dp_plus`          | No       | Carrier SM-DP+ server hostname. `{"type":"string","maxLength":253,"format":"hostname","pattern":"^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"}` |
| `matching_id`         | No       | Private carrier activation token for the selected SM-DP+ server. `{"type":"string","minLength":1,"maxLength":2048}`                                                                                                           |
| `sm_dp_plus_oid`      | No       | Optional carrier object identifier for the separate server and token form. `{"type":"string","maxLength":255,"pattern":"^\\d+(?:\\.\\d+)+$"}`                                                                                 |
| `activate`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                          |
| `force_confirmation`  | No       | `{"type":"boolean"}`                                                                                                                                                                                                          |
| `confirmation_secret` | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                             |
| `confirm_modem`       | Yes      | Repeat the modem ID. Append activate and then force-confirmation, separated by spaces, for each enabled option. `{"type":"string"}`                                                                                           |
| `reason`              | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                             |
