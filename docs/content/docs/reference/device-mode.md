---
title: "Device Mode"
description: "Read device-mode capabilities and request physically confirmed feature changes."
---

## Tools

- [Get RouterOS Device Mode](#get_device_mode)
- [Request Device Mode Feature Update](#update_device_mode_features)

## get_device_mode

**Get RouterOS Device Mode** · Risk: **read**

Read effective RouterOS device-mode features and attempt-count. Use list_script_jobs with the returned job_id before confirmation. After boot, check the requested feature here.

No tool-specific parameters.

## update_device_mode_features

**Request Device Mode Feature Update** · Risk: **dangerous**

Request a device-mode feature or mode setting. Changing mode replaces per-feature overrides. Inspect get_device_mode first. Clearing flagged requires a security audit. Updates consume limited attempts and can cancel a previous request. Omit all progress options to start a router-local job and obtain its job_id. Verify it with list_script_jobs before authorized confirmation. Closing a sampled SSH command can end the request. Never power cycle based on a sample. Normal reboot cancels the request. On CHR confirm the host can cold power cycle the VM. Check get_device_mode after boot.

| Parameter                         | Required | Definition                                                                                                                                                                                                                           |
| --------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                            | No       | Sample only. The SSH command can exit and cancel the request while consuming an attempt. Omit all progress options for activation. `{"type":"boolean"}`                                                                              |
| `duration`                        | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`                        | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval`           | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`                  | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `as_value`                        | No       | Return a JSON progress sample. Confirm the outcome separately before retrying. `{"type":"boolean"}`                                                                                                                                  |
| `progress_file`                   | No       | Private .txt sample. Can end the request immediately even with duration. Confirm with confirm_file. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `append`                          | No       | Append to an existing progress_file. `{"type":"boolean"}`                                                                                                                                                                            |
| `confirm_file`                    | No       | Repeat progress_file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                 |
| `mode`                            | No       | Changes the entire mode and resets prior per-feature overrides; include any overrides to keep in this request. `{"type":"string","enum":["home","basic","advanced","rose"]}`                                                         |
| `scheduler`                       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `socks`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `fetch`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `pptp`                            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `l2tp`                            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `bandwidth_test`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `traffic_gen`                     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `sniffer`                         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `ipsec`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `romon`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `proxy`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `hotspot`                         | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `smb`                             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `email`                           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `zerotier`                        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `container`                       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `install_any_version`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `partitions`                      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `routerboard`                     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `activation_timeout`              | No       | Physical confirmation window, 10 seconds to 1 day (RouterOS duration, e.g. 5m or 00:05:00). `{"type":"string"}`                                                                                                                      |
| `flagging_enabled`                | No       | `{"type":"boolean"}`                                                                                                                                                                                                                 |
| `flagged`                         | No       | Set false only after a security audit of the router configuration. `{"type":"boolean"}`                                                                                                                                              |
| `confirm_mode_resets_overrides`   | No       | Required with mode: existing per-feature overrides will be reset unless included in this request. `{"type":"boolean","const":true}`                                                                                                  |
| `confirm_flagged_audit_complete`  | No       | Required to clear flagged after auditing configuration, passwords, and RouterOS version. `{"type":"boolean","const":true}`                                                                                                           |
| `physical_confirmation_available` | Yes      | Operator is physically present and has authorized the device-mode change. `{"type":"boolean","const":true}`                                                                                                                          |
| `reason`                          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                    |
