---
title: "Firmware Lifecycle"
description: "Zero-touch RouterOS upgrade pipeline: discover available releases, compare versions, stage packages, capture pre-upgrade health snapshots, execute upgrades with optional maintenance-window scheduling, and verify post-upgrade health — with automatic RouterOS fallback on failure."
---

## Tools

- [Check Firmware Updates](#firmware_check)
- [Stage Firmware Packages](#firmware_stage)
- [Upgrade Firmware](#firmware_upgrade)
- [Firmware Status & Health Check](#firmware_status)

## firmware_check

**Check Firmware Updates** · Risk: **read**

Discover available RouterOS updates for a single device or the entire fleet. Queries the configured update channel, compares installed vs. latest version, flags outdated firmware, and assesses upgrade readiness (CPU, memory, version jump). It reads only: it does not change the update channel (use configure_routeros_settings on /system/package/update to change it without staging packages). Use `firmware_status` for detailed package/routerboard info; use `firmware_stage` to download packages after confirming an update is available.

| Parameter | Required | Definition                                                                                                   |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `fleet`   | No       | Check all configured devices instead of just one. `{"default":false,"type":"boolean"}`                       |
| `devices` | No       | Specific device names to check (fleet mode). Omit to check all. `{"type":"array","items":{"type":"string"}}` |

## firmware_stage

**Stage Firmware Packages** · Risk: **write**

Download and pre-stage RouterOS update packages on the device WITHOUT installing or rebooting (`/system package update download`). Use after `firmware_check` confirms an update is available. Once staged, use `firmware_upgrade` to install during a maintenance window. The download runs in the background on the device; re-run `firmware_status` to verify the download completed. With progress options, return the requested sample instead of claiming packages are staged.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                 |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Take a single progress sample. Set duration instead for a bounded window. Sampling does not stop the operation. `{"type":"boolean"}`                                                                                                                                                       |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                                                                                 |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                                                                        |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                       |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                                                                               |
| `as_value`              | No       | Return a JSON progress sample. Confirm the outcome separately before retrying. `{"type":"boolean"}`                                                                                                                                                                                        |
| `proplist`              | No       | Distinct progress columns for immediate download or install. Status is always checked. No changelog. `{"minItems":1,"maxItems":8,"type":"array","items":{"type":"string","enum":["channel","mode","check-certificate","ip-version","vrf","installed-version","latest-version","status"]}}` |
| `ignore_missing`        | No       | Allow upgrading the main RouterOS package when extra packages are missing. Review compatibility first. Use unset to send !ignore-missing. `{"anyOf":[{"type":"boolean"},{"type":"string","const":"unset"}]}`                                                                               |
| `file`                  | No       | Save one immediate progress sample on the router as a private .txt file. Verify the outcome with firmware_status. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}`                                         |
| `append`                | No       | Append to an existing .txt file instead of creating a new file. `{"type":"boolean"}`                                                                                                                                                                                                       |
| `confirm_file`          | No       | Repeat file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                                                                                |
| `channel`               | No       | Set the update channel before downloading. Omit to keep the current channel. Development builds are experimental. `{"type":"string","enum":["stable","long-term","testing","development"]}`                                                                                                |

## firmware_upgrade

**Upgrade Firmware** · Risk: **dangerous**

Execute the RouterOS upgrade pipeline on a device. Takes a pre-upgrade health snapshot, installs staged packages (device reboots automatically), and optionally schedules the upgrade for a future maintenance window. Prepare backups and independent recovery first. Progress samples are for immediate installs only and do not verify reboot. Use `firmware_check` first to verify an update is available, and `firmware_stage` to pre-download packages. After the device reboots, use `firmware_status` to verify the upgrade and run the post-upgrade health comparison. Requires `confirm=true`. Expect downtime. Verify the target version after reconnecting.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                 |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `confirm`               | Yes      | Must be true to execute the upgrade. Device will reboot. `{"type":"boolean"}`                                                                                                                                                                                                              |
| `once`                  | No       | Take a single progress sample. Set duration instead for a bounded window. Sampling does not stop the operation. `{"type":"boolean"}`                                                                                                                                                       |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                                                                                 |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                                                                        |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                                                       |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                                                                               |
| `as_value`              | No       | Return a JSON progress sample. Confirm the outcome separately before retrying. `{"type":"boolean"}`                                                                                                                                                                                        |
| `proplist`              | No       | Distinct progress columns for immediate download or install. Status is always checked. No changelog. `{"minItems":1,"maxItems":8,"type":"array","items":{"type":"string","enum":["channel","mode","check-certificate","ip-version","vrf","installed-version","latest-version","status"]}}` |
| `ignore_missing`        | No       | Allow upgrading the main RouterOS package when extra packages are missing. Review compatibility first. Use unset to send !ignore-missing. `{"anyOf":[{"type":"boolean"},{"type":"string","const":"unset"}]}`                                                                               |
| `file`                  | No       | Save one immediate progress sample on the router as a private .txt file. Verify the outcome with firmware_status. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}`                                         |
| `append`                | No       | Append to an existing .txt file instead of creating a new file. `{"type":"boolean"}`                                                                                                                                                                                                       |
| `confirm_file`          | No       | Repeat file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                                                                                |
| `schedule_time`         | No       | Schedule the upgrade for a future time instead of immediate execution. Format: HH:MM:SS (e.g. '03:00:00' for 3 AM). The device will reboot at this time. `{"type":"string","pattern":"^(?:[01]\\d\|2[0-3]):[0-5]\\d:[0-5]\\d$"}`                                                           |
| `schedule_date`         | No       | Requires schedule_time. Use YYYY-MM-DD or mmm/DD/YYYY. Omit to use today (or the next occurrence of schedule_time). `{"type":"string"}`                                                                                                                                                    |
| `upgrade_routerboard`   | No       | Request a RouterBOARD firmware upgrade before starting the RouterOS installation. Verify both versions after reboot. `{"default":false,"type":"boolean"}`                                                                                                                                  |
| `capture_health`        | No       | Capture a pre-upgrade health snapshot for later comparison. `{"default":true,"type":"boolean"}`                                                                                                                                                                                            |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                          |

## firmware_status

**Firmware Status & Health Check** · Risk: **read**

Show detailed firmware status for a device: RouterOS version, architecture, installed packages, RouterBOARD firmware, update channel status, and upgrade readiness assessment. Set `post_check=true` after an upgrade to capture a post-upgrade health snapshot and compare it against the pre-upgrade baseline — verifying routes, interfaces, sessions, and system resources came back healthy. For fleet-wide status use `firmware_check` with `fleet=true`.

| Parameter              | Required | Definition                                                                                                                                                                |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `post_check`           | No       | Capture a health snapshot and compare against the pre-upgrade baseline. Use after an upgrade to verify the device came back healthy. `{"default":false,"type":"boolean"}` |
| `pre_snapshot_version` | No       | The version that was running before the upgrade (for comparison context). If not provided, the post-check captures the snapshot without comparison. `{"type":"string"}`   |
