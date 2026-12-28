---
title: "Wi-Fi Optimizer"
description: "Survey RF channel usage and tune a wireless radio to the least-congested frequency, with preview-before-apply (legacy `/interface wireless`)."
---

## Tools

- [Check WiFi channel rollback](#get_wifi_channel_trial_status)
- [Temporarily switch a WiFi channel profile](#trial_wifi_channel)
- [Survey & Tune Legacy Wi-Fi Channel (Disruptive)](#tune_wifi_channel)

## get_wifi_channel_trial_status

**Check WiFi channel rollback** · Risk: **read**

Read the current direct channel override (null means inherited) and optionally check a rollback job ID from trial_wifi_channel. A finished job alone does not prove restoration. Compare the override to the previous value.

| Parameter   | Required | Definition                                        |
| ----------- | -------- | ------------------------------------------------- |
| `interface` | Yes      | `{"type":"string","minLength":1}`                 |
| `job_id`    | No       | `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## trial_wifi_channel

**Temporarily switch a WiFi channel profile** · Risk: **dangerous**

RouterOS 7.15+ wifi. Preview a temporary channel profile change. With confirm=true, sample latency, arm a background rollback on the router before switching, and sample again. Clients may disconnect. Use wired management. Do not overlap trials. Rollback survives SSH loss, but not a router reboot or job cancellation. Check get_wifi_channel_trial_status after expiry.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`   | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `profile`     | Yes      | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `seconds`     | No       | `{"default":60,"type":"integer","minimum":30,"maximum":300}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ping_target` | Yes      | A host reached over the tested radio `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `confirm`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `reason`      | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## tune_wifi_channel

**Survey & Tune Legacy Wi-Fi Channel (Disruptive)** · Risk: **write**

Runs an RF survey on a wireless radio (`/interface wireless frequency-monitor`, blocking for `duration`), finds the least-congested channel. Even a survey can disconnect clients. Obtain approval and set confirm=true. DEFAULTS TO A DRY RUN (`apply=false`) — it surveys and recommends; set `apply=true` to set the radio to the best frequency (`/interface wireless set`). Targets ONLY the LEGACY wireless stack, including legacy drivers on v7; for modern wifi/wifiwave2 use get_wireless_interface_status for a non-disruptive current-channel read or scan_wifi_channels for an explicitly approved, disruptive channel-load survey (no auto-tuning). Returns the per-channel usage finding and the chosen frequency.

| Parameter                  | Required | Definition                                                                                                                                                     |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`                | Yes      | Wireless interface, e.g. 'wlan1' `{"type":"string","minLength":1}`                                                                                             |
| `duration`                 | No       | 1 to 30 seconds, e.g. 5 or 5s. `{"default":"5","type":"string","maxLength":32}`                                                                                |
| `confirm`                  | No       | Explicit approval for a potentially disruptive survey, even with apply=false. `{"default":false,"type":"boolean"}`                                             |
| `freeze_frame_interval_ms` | No       | Display refresh in milliseconds, at most the survey duration. `{"type":"integer","minimum":20,"maximum":30000}`                                                |
| `proplist`                 | No       | Unique output columns including freq and use, optionally nf. `{"minItems":2,"maxItems":3,"type":"array","items":{"type":"string","enum":["freq","use","nf"]}}` |
| `apply`                    | No       | false = survey & recommend (default); true = set it `{"default":false,"type":"boolean"}`                                                                       |
