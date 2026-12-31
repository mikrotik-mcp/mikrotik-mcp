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

| Parameter     | Required | Definition                                             |
| ------------- | -------- | ------------------------------------------------------ |
| `show_ids`    | No       | Include stable row IDs for reset. `{"type":"boolean"}` |
| `name_filter` | No       | `{"type":"string"}`                                    |

## monitor_lte_interface

**Monitor LTE / 5G Signal & Modem Info** · Risk: **read**

Reads live cellular metrics (`/interface lte monitor ... once`) — RSRP, RSRQ, SINR, RSSI, CQI, primary/CA bands, cell-id, operator PLMN, IMEI, IMSI, and registration status. Read once by default, or supply duration for up to 5s of text samples. Use proplist to select columns and as_value for one JSON object.

| Parameter               | Required | Definition                                                                                                                                                                                                                           |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Single snapshot by default. For repeated sampling omit once or use false and supply duration. `{"type":"boolean"}`                                                                                                                   |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `proplist`              | No       | Distinct public columns from describe_routeros_fields. Use operation=monitor-traffic for traffic rates or monitor for status. `{"minItems":1,"maxItems":66,"type":"array","items":{"type":"string","pattern":"^[a-z0-9.-]{1,64}$"}}` |
| `as_value`              | No       | Return one JSON snapshot even with duration. Multiple interfaces return an array. Omit for a text sample series. Native units can differ across versions. `{"type":"boolean"}`                                                       |
| `name`                  | No       | LTE interface name, e.g. 'lte1' `{"default":"lte1","type":"string"}`                                                                                                                                                                 |

## update_lte_interface

**Update LTE / 5G Interface** · Risk: **write-idempotent**

Updates an LTE/5G interface (`/interface lte set [find name=...]`) — APN profile, network-mode (3g/lte/5g), band lock, PIN, allow-roaming, MTU, or disabled state. Supports `unset`.

| Parameter       | Required | Definition                                                                                                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new_name`      | No       | Rename the selected LTE interface after checking for collisions. `{"type":"string","pattern":"^\\S+$"}`                                                      |
| `modem_init`    | No       | Model-specific AT%CLCMD or AT^SYSCFGEX configuration applied on modem initialization. Empty clears it. `{"type":"string","maxLength":512}`                   |
| `nr_band`       | No       | `{"type":"string","pattern":"^(?:[1-9]\\d*(?:,[1-9]\\d*)*)?$"}`                                                                                              |
| `sms_read`      | No       | `{"type":"boolean"}`                                                                                                                                         |
| `operator`      | No       | MCC and MNC, preserving leading zeros. Empty clears the lock. `{"type":"string","pattern":"^(?:\\d{5,6})?$"}`                                                |
| `sms_protocol`  | No       | `{"type":"string","enum":["mbim","at","qmi","auto"]}`                                                                                                        |
| `name`          | Yes      | `{"type":"string"}`                                                                                                                                          |
| `master`        | No       | `{"type":"string","minLength":1}`                                                                                                                            |
| `apn_profile`   | No       | One APN profile. Uses apn-profiles before 7.26. `{"type":"string","minLength":1,"pattern":"^[^,]+$"}`                                                        |
| `apn_profiles`  | No       | Legacy APN list. RouterOS 7.26+ accepts only one profile. `{"type":"string","minLength":1}`                                                                  |
| `network_mode`  | No       | Comma-separated gsm,3g,lte,5g. Use lte,5g for NSA or 5g alone for SA only. `{"type":"string","pattern":"^(?:gsm\|3g\|lte\|5g)(?:,(?:gsm\|3g\|lte\|5g))*$"}`  |
| `band`          | No       | Comma-separated LTE bands to lock, e.g. '3,7,20' `{"type":"string","pattern":"^(?:[1-9]\\d*(?:,[1-9]\\d*)*)?$"}`                                             |
| `pin`           | No       | SIM PIN or empty to clear. Incorrect attempts can lock the SIM. `{"anyOf":[{"type":"string","pattern":"^\\d{4,8}$"},{"type":"string","const":""}]}`          |
| `allow_roaming` | No       | `{"type":"boolean"}`                                                                                                                                         |
| `mtu`           | No       | Use auto for network-advertised MTU on supported MBIM modems. `{"anyOf":[{"type":"integer","minimum":68,"maximum":65535},{"type":"string","const":"auto"}]}` |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                          |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                         |
| `unset`         | No       | `{"type":"array","items":{"type":"string","enum":["network-mode","network_mode","modem-init","modem_init"]}}`                                                |

## list_lte_apn_profiles

**List LTE APN Profiles** · Risk: **read**

Lists cellular APN profiles (`/interface lte apn print detail`).

No tool-specific parameters.

## create_lte_apn_profile

**Create LTE APN Profile** · Risk: **write**

Creates an LTE APN profile (`/interface lte apn add`) with APN name, authentication, IP type (auto/ipv4/ipv6), default route, and passthrough options.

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
| `default_route_distance`  | No       | Used when add_default_route is enabled. `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                            |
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
| `as_value`       | No       | Return JSON with output for an AT query or only eid_suffix for the eSIM ID. `{"type":"boolean"}`                          |
| `input`          | No       | `{"type":"string","enum":["AT+CSQ","AT+CGMR"]}`                                                                           |
| `wait`           | No       | LTE at-chat only. Wait three seconds (default true), or return on the first modem output with false. `{"type":"boolean"}` |

## provision_lte_profile

**Provision an eSIM profile on one LTE modem** · Risk: **dangerous**

Supply either activation_secret (full carrier code) or sm_dp_plus with matching_id. Codes may be single-use. Activation defaults to off and may disconnect management when enabled. force_confirmation accepts the profile without another prompt. Confirm both choices explicitly. Never retry automatically or put codes in the reason.

| Parameter               | Required | Definition                                                                                                                                                                                                                                     |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                                              |
| `activation_secret`     | No       | `{"type":"string","minLength":1,"maxLength":2048}`                                                                                                                                                                                             |
| `progress_file`         | No       | Private .txt progress sample on this router. Confirm with confirm_file. The receipt cannot verify completion. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `append`                | No       | Append to an existing progress_file. `{"type":"boolean"}`                                                                                                                                                                                      |
| `confirm_file`          | No       | Repeat progress_file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                           |
| `sm_dp_plus`            | No       | Carrier SM-DP+ server hostname. `{"type":"string","maxLength":253,"format":"hostname","pattern":"^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"}`                  |
| `matching_id`           | No       | Private carrier activation token for the selected SM-DP+ server. `{"type":"string","minLength":1,"maxLength":2048}`                                                                                                                            |
| `sm_dp_plus_oid`        | No       | Optional carrier object identifier for the separate server and token form. `{"type":"string","maxLength":255,"pattern":"^\\d+(?:\\.\\d+)+$"}`                                                                                                  |
| `activate`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                           |
| `force_confirmation`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                           |
| `confirmation_secret`   | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                              |
| `once`                  | No       | Request one progress sample. The carrier may still be processing the profile. `{"type":"boolean"}`                                                                                                                                             |
| `interval`              | No       | Progress refresh interval from 20ms through 5s. Do not combine with once=true. `{"type":"string","maxLength":32}`                                                                                                                              |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                           |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                                   |
| `as_value`              | No       | Return a JSON progress sample, with status by default. This does not confirm registration. `{"type":"boolean"}`                                                                                                                                |
| `proplist`              | No       | Distinct progress columns. Responses mask ICCID. Private files store the selected columns unmasked. Status is always checked. `{"minItems":1,"maxItems":4,"type":"array","items":{"type":"string","enum":["iccid","spn","name","status"]}}`    |
| `confirm_modem`         | Yes      | Repeat the modem ID. Append activate and then force-confirmation, separated by spaces, for each enabled option. `{"type":"string"}`                                                                                                            |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                              |
