---
title: "System"
description: "Identity, resources, health, clock/NTP, packages, reboot/shutdown."
---

## Tools

- [Get System Identity](#get_system_identity)
- [Set System Identity](#set_system_identity)
- [Get System Resources](#get_system_resources)
- [Inspect memory and storage counters](#diagnose_resource_usage)
- [Get Per-Core CPU Load](#get_system_cpu)
- [Get System Health Sensors](#get_system_health)
- [Get RouterBOARD Hardware Info](#get_routerboard)
- [Get System Clock](#get_system_clock)
- [Set System Clock](#set_system_clock)
- [Get NTP Client Configuration](#get_ntp_client)
- [Set NTP Client Configuration](#set_ntp_client)
- [List Installed Packages](#get_installed_packages)
- [Check for RouterOS Updates](#check_for_updates)
- [Get System Change History](#get_system_history)
- [Reboot System](#reboot_system)
- [Shutdown System](#shutdown_system)
- [Schedule or cancel one RouterOS package change](#schedule_routeros_package)
- [Apply pending RouterOS package changes and reboot](#apply_routeros_package_changes)
- [Power-cycle one hardware bus](#cycle_usb_bus_power)
- [Review or apply one RouterOS history step](#apply_routeros_history_step)
- [Request an installation, disk or routing diagnostic](#run_routeros_health_check)
- [Renew a CHR license or initialize a cloned free CHR ID](#manage_chr_license)
- [Review a downgrade, Netinstall cache or selected installation](#request_routeros_installation)

## get_system_identity

**Get System Identity** · Risk: **read**

Read the system identity (hostname) (`/system identity print`). Use to confirm the name the router announces to neighbors, Winbox, and SSH prompts. Returns the current `name` field. To change it use `set_system_identity`.

No tool-specific parameters.

## set_system_identity

**Set System Identity** · Risk: **write**

Set the system hostname (`/system identity set`) — the name shown in neighbor discovery, Winbox title bar, and SSH prompts. To read the current value use `get_system_identity`. Returns the updated identity after the change.

| Parameter | Required | Definition                                                                                                   |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `name`    | Yes      | System identity, 1 to 64 UTF-8 bytes. Spaces are preserved. `{"type":"string","minLength":1,"maxLength":64}` |

## get_system_resources

**Get System Resources** · Risk: **read**

Return system resource counters (`/system resource print`) — CPU load and count, free/total memory, uptime, board name, RouterOS version, and architecture. Use to assess load or confirm firmware version. For hardware sensor readings (voltage, temperature) use `get_system_health`; for hardware model and serial number use `get_routerboard`.

No tool-specific parameters.

## diagnose_resource_usage

**Inspect memory and storage counters** · Risk: **read**

Select RouterOS memory, storage, routing process, DNS cache, proxy and User Manager database counters. PPP and user sessions, IPv6 allocations, scripts and environment entries are count-only. Missing counters are unavailable. Use get_system_resources for totals.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                  |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sections` | Yes      | Only query the requested sections `{"minItems":1,"maxItems":11,"type":"array","items":{"type":"string","enum":["dns_entries","ipv6_allocations","ppp_sessions","user_sessions","scripts","environment","resources","dns","database","processes","proxy"]}}` |

## get_system_cpu

**Get Per-Core CPU Load** · Risk: **read**

Return per-core CPU utilization breakdown (`/system resource cpu print`) — load, IRQ, and disk percentage for each individual CPU core. Use to detect single-core bottlenecks (for example single-threaded OpenVPN or PPPoE processing) when aggregate CPU load in `get_system_resources` looks low.

No tool-specific parameters.

## get_system_health

**Get System Health Sensors** · Risk: **read**

Read hardware health sensor values (`/system health print`) — PSU voltage, CPU/board temperature, and fan speed. Not all models expose sensors; returns a 'no sensors available' message for those. On x86 omit terse. For individual x86 sensors use read_routeros_settings with menu=/system/health. For CPU load and memory usage use `get_system_resources`; for board model and serial number use `get_routerboard`.

| Parameter | Required | Definition                                                                                            |
| --------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `terse`   | No       | Return redacted native terse layout for the first 100 matches, capped at 16 KiB. `{"type":"boolean"}` |

## get_routerboard

**Get RouterBOARD Hardware Info** · Risk: **read**

Return RouterBOARD hardware details (`/system routerboard print`) — model name, serial number, current firmware version, and available upgrade firmware. Use to identify physical hardware or confirm firmware state. For RouterOS version and resource usage use `get_system_resources`; for sensor readings use `get_system_health`.

No tool-specific parameters.

## get_system_clock

**Get System Clock** · Risk: **read**

Read the current system date, time, and time-zone (`/system clock print`). Use to verify clock accuracy before troubleshooting logs or certificate validity. To adjust the clock use `set_system_clock`; for NTP synchronization status use `get_ntp_client`.

No tool-specific parameters.

## set_system_clock

**Set System Clock** · Risk: **write**

Set local time zone, date and time in that order. Separate commands avoid an incorrect offset across daylight saving changes. Disable time_zone_autodetect to keep a manually chosen zone. Check NTP and cloud time settings if the clock changes again. Earlier steps can remain applied on failure.

| Parameter              | Required | Definition                                                                                                                          |
| ---------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `time_zone_name`       | No       | Case-sensitive time zone, e.g. Europe/Riga or manual. `{"type":"string","minLength":1,"maxLength":128}`                             |
| `date`                 | No       | Local YYYY-MM-DD or legacy mmm/DD/YYYY. RouterOS ignores instants after 2038-01-19 03:14:07 UTC. `{"type":"string","maxLength":12}` |
| `time`                 | No       | Local HH:MM:SS, e.g. 13:45:00. `{"type":"string","maxLength":32}`                                                                   |
| `time_zone_autodetect` | No       | Detect the time zone from the public IP `{"type":"boolean"}`                                                                        |

## get_ntp_client

**Get NTP Client Configuration** · Risk: **read**

Read NTP client settings and synchronization status (`/system ntp client print`) — enabled state, server list, and last sync result. Use to verify whether the router clock is synchronizing automatically. To enable NTP or change servers use `set_ntp_client`; to read the resulting system time use `get_system_clock`.

No tool-specific parameters.

## set_ntp_client

**Set NTP Client Configuration** · Risk: **write**

Configure the NTP client (`/system ntp client set`) — enable or disable it and optionally replace static servers (e.g. `'0.pool.ntp.org,1.pool.ntp.org'`). A replacement removes omitted sources and their per-server settings. To read current NTP status use `get_ntp_client`; to set the clock manually instead use `set_system_clock`. Returns the updated NTP client configuration after the change.

| Parameter | Required | Definition                                                                                                                                                                                                     |
| --------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled` | No       | Enable or disable the NTP client `{"type":"boolean"}`                                                                                                                                                          |
| `servers` | No       | Full static NTP server list separated by commas or spaces. Omit to keep existing rows. Built-in RouterOS 6 accepts two IP addresses plus DNS names. Omit mode and vrf there. `{"type":"string","minLength":1}` |
| `mode`    | No       | NTP client operating mode `{"type":"string","enum":["unicast","broadcast","multicast","manycast"]}`                                                                                                            |
| `vrf`     | No       | VRF the NTP client operates in (e.g. 'main') `{"type":"string","minLength":1}`                                                                                                                                 |

## get_installed_packages

**List Installed Packages** · Risk: **read**

List all RouterOS software packages installed on the device (`/system package print`) including name, version, and enabled state. Use to confirm which feature packages (e.g. `routing`, `security`, `wireless`) are present. To check for newer versions available on the update channel use `check_for_updates`.

No tool-specific parameters.

## check_for_updates

**Check for RouterOS Updates** · Risk: **read**

Query the configured RouterOS update channel without downloading packages. By default wait for the result. Set once=true to see the initial status or duration to sample progress. Only a completed check can confirm the latest version. Use get_installed_packages for the installed inventory.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                                               |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `once`                  | No       | Read one progress sample. Omit for a full check or supply duration for a bounded sample window. `{"type":"boolean"}`                                                                                                                                                                                                                     |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                                               |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                                      |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                                                                     |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                                                                                                                             |
| `as_value`              | No       | Return one JSON status object, including the last sample for a timed check. `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `fetch_changelog`       | No       | Request release notes from the update server. Allow the check to finish for complete notes. `{"type":"boolean"}`                                                                                                                                                                                                                         |
| `proplist`              | No       | Distinct update columns on supported releases. Include status to see progress and errors. For changelog also set fetch_changelog=true. `{"minItems":1,"maxItems":9,"type":"array","items":{"type":"string","enum":["channel","mode","check-certificate","ip-version","vrf","installed-version","latest-version","status","changelog"]}}` |

## get_system_history

**Get System Change History** · Risk: **read**

Read the system change history log (`/system history print`) — a record of recent configuration actions applied to the device, including undo/redo entries. Use detail, action_filter, since, until or limit for scoped JSON on RouterOS 7 with :serialize. Returns up to 25 matches by default. Scheduler names come from explicit attribution only. Undo and redo bodies are never returned.

| Parameter       | Required | Definition                                                                                                                    |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `detail`        | No       | `{"type":"boolean"}`                                                                                                          |
| `action_filter` | No       | Exact RouterOS action. `{"type":"string","minLength":1,"maxLength":128}`                                                      |
| `since`         | No       | Inclusive router-local time, YYYY-MM-DD HH:mm:ss. `{"type":"string","pattern":"^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d$"}` |
| `until`         | No       | Inclusive router-local time, YYYY-MM-DD HH:mm:ss. `{"type":"string","pattern":"^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d$"}` |
| `limit`         | No       | `{"type":"integer","minimum":1,"maximum":100}`                                                                                |

## reboot_system

**Reboot System** · Risk: **dangerous**

Send a reboot command to the device (`/system reboot`). This is a high-blast-radius action: all connections drop and the device is offline for 1-2 minutes while it restarts. Must pass `confirm=true` or the command is rejected without touching the device. For a permanent power-off use `shutdown_system`.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirm` | Yes      | Must be true to actually reboot the device `{"type":"boolean"}`                                                                                                                   |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## shutdown_system

**Shutdown System** · Risk: **dangerous**

Power off the device (`/system shutdown`). This is a high-blast-radius action: all connections drop and the device remains offline until physically powered on again. Must pass `confirm=true` or the command is rejected without touching the device. For a temporary restart use `reboot_system`.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirm` | Yes      | Must be true to actually shut down the device `{"type":"boolean"}`                                                                                                                |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## schedule_routeros_package

**Schedule or cancel one RouterOS package change** · Risk: **dangerous**

Schedule enable, disable or uninstall on one named RouterOS package. Use unschedule to cancel a pending action. Read get_installed_packages first. This tool never calls apply-changes and never reboots the router. A later reboot can apply scheduled changes.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$"}`                                                                                                                 |
| `action`         | Yes      | `{"type":"string","enum":["enable","disable","uninstall","unschedule"]}`                                                                                                          |
| `confirm_target` | Yes      | Repeat the action and package name separated by a space. `{"type":"string"}`                                                                                                      |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## apply_routeros_package_changes

**Apply pending RouterOS package changes and reboot** · Risk: **dangerous**

Apply pending package changes and REBOOT. Read get_installed_packages first. Confirm the full set of package names scheduled for changes, the target router, a maintenance window and a recovery path. An SSH disconnect is not proof of success. Recheck installed packages after reconnecting.

| Parameter        | Required | Definition                                                                                                                                                                                                   |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages`       | Yes      | `{"minItems":1,"maxItems":128,"type":"array","items":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$"}}`                                                                                       |
| `confirm_reboot` | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                                            |
| `ignore_missing` | No       | Allow upgrading the main RouterOS package when extra packages are missing. Review compatibility first. Use unset to send !ignore-missing. `{"anyOf":[{"type":"boolean"},{"type":"string","const":"unset"}]}` |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                            |

## cycle_usb_bus_power

**Power-cycle one hardware bus** · Risk: **dangerous**

Reset power to one selected bus on supported hardware. All attached storage and modems on the bus can lose power. Verify an independent management route and unmount disks first. Select the supported menu explicitly. No fallback or automatic retry.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `menu`           | Yes      | `{"type":"string","enum":["/system/resource/hardware/usb-power-reset","/system/resource/hardware/power-reset","/system/routerboard/usb/power-reset"]}`                            |
| `bus`            | Yes      | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                    |
| `slot`           | No       | USB slot on the selected bus, only for hardware/usb-power-reset. `{"type":"integer","minimum":0,"maximum":255}`                                                                   |
| `seconds`        | Yes      | `{"type":"integer","minimum":1,"maximum":10}`                                                                                                                                     |
| `confirm_target` | Yes      | Repeat full menu path, bus, optional slot and seconds separated by spaces. `{"type":"string"}`                                                                                    |
| `disks_safe`     | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## apply_routeros_history_step

**Review or apply one RouterOS history step** · Risk: **dangerous**

Undo or redo one step in the current RouterOS history. Review get_system_history first, avoid concurrent changes and keep an independent recovery route. Omit approval to obtain an action, device and history fingerprint. Repeat it only after review. History may be session-specific. Never retries or loops.

| Parameter  | Required | Definition                                                                                                                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`   | Yes      | `{"type":"string","enum":["undo","redo"]}`                                                                                                                                        |
| `approval` | No       | `{"type":"string","pattern":"^[a-f0-9]{64}$"}`                                                                                                                                    |
| `reason`   | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## run_routeros_health_check

**Request an installation, disk or routing diagnostic** · Risk: **dangerous**

Rescan local storage, check installation or disk, request a nexthop graph, or create one local support file. On supported non-CHR hardware, /system/license/output writes a private support.txt in a new directory under the MCP host backup folder. Keep it private. Disk checking can disrupt service. Confirm maintenance access. Diagnostic files can contain private information. Never uploads files. Installation and sup-output wait for completion by default. Sampling may return before completion. Check the router before retrying.

| Parameter               | Required | Definition                                                                                                                                                                                                                              |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`                | Yes      | `{"type":"string","enum":["/disk/scan","/system/check-installation","/system/check-disk","/system/sup-output","/system/license/output","/routing/nexthop/dump-dot"]}`                                                                   |
| `once`                  | No       | Read one progress sample. Omit for a full check or supply duration for a bounded sample window. `{"type":"boolean"}`                                                                                                                    |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                              |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                     |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                    |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                            |
| `as_value`              | No       | Return installation status, support file progress and verification, or the empty result of a disk scan or supported nexthop dump as JSON. `{"type":"boolean"}`                                                                          |
| `filename`              | No       | New support file in an existing router directory. The .rif suffix is optional. Defaults to supout.rif. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `append`                | No       | Send the native sup-output append flag only for a new filename. RouterOS can replace an existing report. Add a space and append to confirm_target. `{"type":"boolean"}`                                                                 |
| `confirm_target`        | Yes      | For license output repeat device name, a space and /system/license/output. Otherwise repeat the action path and applicable filename as supplied, or supout.rif for the default support file, separated by a space. `{"type":"string"}`  |
| `output_width`          | No       | Command output width for sup-output, 80 to 999 columns. `{"type":"integer","minimum":80,"maximum":999}`                                                                                                                                 |
| `unset_output_width`    | No       | Send !output-width for sup-output. Omit output_width. `{"type":"boolean"}`                                                                                                                                                              |
| `maintenance_window`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                    |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                       |

## manage_chr_license

**Renew a CHR license or initialize a cloned free CHR ID** · Risk: **dangerous**

Verify the current CHR system ID first. Generate a new ID only for a newly cloned free instance before any trial or paid license. Renewal sends the supplied account credentials to MikroTik from the router. Use only a trusted client and router. Confirm the intended license level and entitlement.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system_id`      | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9+/-]{4,64}$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"generate-new-id"},"never_licensed_clone":{"type":"boolean","const":true}},"required":["action","never_licensed_clone"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"renew"},"once":{"description":"Take a single progress sample. Set duration instead for a bounded window. Sampling does not stop the operation.","type":"boolean"},"duration":{"description":"Read samples for 20ms through 5s. At most 25 intervals.","type":"string","maxLength":32},"interval":{"description":"Sampling interval from 20ms to 5s with duration. Defaults to 1s.","type":"string","maxLength":32},"freeze_frame_interval":{"description":"Display refresh from 20ms to 30s.","type":"string","maxLength":32},"without_paging":{"description":"Disable paging in the RouterOS console.","type":"boolean"},"as_value":{"description":"Return a JSON progress sample. Confirm the outcome separately before retrying.","type":"boolean"},"progress_file":{"description":"Private .txt progress sample on this router. Confirm with confirm_file. The receipt cannot verify completion.","type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"},"append":{"description":"Append to an existing progress_file.","type":"boolean"},"confirm_file":{"description":"Repeat progress_file exactly. For append add a space and append.","type":"string"},"account":{"type":"string","minLength":1,"maxLength":254},"password":{"type":"string","minLength":1,"maxLength":512},"level":{"type":"string","enum":["p1","p10","p-unlimited"]}},"required":["action","account","password","level"],"additionalProperties":false}]}` |
| `confirm_target` | Yes      | Repeat action, current system ID and requested level for renewal separated by spaces. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## request_routeros_installation

**Review a downgrade, Netinstall cache or selected installation** · Risk: **dangerous**

Download selected Netinstall packages to cache for an architecture (omit version to use the update channel unless using copy_from with a verified cache ID), request installation on one verified Netinstall client with no automatic reboot by default, or request a local downgrade and reboot using verified uploaded packages. Installation can erase the target. Require explicit physical recovery and backups for installation or downgrade. Confirm the selected device and target version. A timeout or reboot prompt does not prove success.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`        | No       | Required for installation and downgrade. Only cache may omit version. `{"type":"string","pattern":"^7\\.\\d{1,3}(?:\\.\\d{1,3})?$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"cache"},"copy_from":{"description":"Stable cache row .id. Supply the target version, arch and packages explicitly. Only requests a download, never an install.","type":"string","pattern":"^\\*[0-9a-fA-F]+$"},"packages":{"minItems":1,"maxItems":23,"type":"array","items":{"anyOf":[{"type":"string","enum":["container","dude","extra-nic","gps","iot","iot-bt-extra","lora","lte","netinstall","openflow","rose-storage","switch-marvell","tr069-client","ups","user-manager","wifi-halow-mm","wifi-mediatek","wifi-qcom","wifi-qcom-ac","wifi-qcom-be","wireless","zerotier"]},{"type":"string","const":"routeros"}]}},"as_value":{"description":"Request structured cache results. Only public IDs, paths and status are returned.","type":"boolean"},"arch":{"type":"string","enum":["arm","arm64","mipsbe","mmips","ppc","smips","tile","x86"]}},"required":["action","arch"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"install"},"auto_reboot":{"description":"After successful installation. Defaults to none. Explicit reboot or shutdown requires matching confirmation.","type":"string","enum":["none","reboot","shutdown"]},"extra_packages":{"description":"Additional packages supported by the target architecture. RouterOS is implicit.","minItems":1,"maxItems":22,"type":"array","items":{"type":"string","enum":["container","dude","extra-nic","gps","iot","iot-bt-extra","lora","lte","netinstall","openflow","rose-storage","switch-marvell","tr069-client","ups","user-manager","wifi-halow-mm","wifi-mediatek","wifi-qcom","wifi-qcom-ac","wifi-qcom-be","wireless","zerotier"]}},"id":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"},"mac":{"type":"string","pattern":"^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$"},"backup_verified":{"type":"boolean","const":true},"physical_recovery":{"type":"boolean","const":true},"confirm_erase":{"type":"boolean","const":true}},"required":["action","id","mac","backup_verified","physical_recovery","confirm_erase"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"downgrade"},"packages":{"minItems":1,"maxItems":64,"type":"array","items":{"type":"string","pattern":"^[A-Za-z0-9_.-]+\\.npk$"}},"backup_verified":{"type":"boolean","const":true},"physical_recovery":{"type":"boolean","const":true},"confirm_reboot":{"type":"boolean","const":true}},"required":["action","packages","backup_verified","physical_recovery","confirm_reboot"],"additionalProperties":false}]}` |
| `confirm_target` | Yes      | Repeat action and version (latest for cache without version), then architecture for cache, ID and MAC for install, or reboot for downgrade. For cache and install append any selected package names joined by commas in input order. For a cache copy append copy-from=*ID as a final part. For install with reboot or shutdown append auto-reboot=reboot or auto-reboot=shutdown. Separate parts with spaces. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
