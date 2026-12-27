---
title: "Wireless"
description: "Wi-Fi SSID/security profiles, non-disruptive runtime channel monitoring and approved RF surveys (wifi, wifiwave2 and legacy wireless). Manage client access rules by MAC and stable ID."
---

## Tools

- [Inspect effective WiFi settings and passive radio metrics](#inspect_wifi_radio)
- [Create Wireless Interface](#create_wireless_interface)
- [List Wireless Interfaces](#list_wireless_interfaces)
- [Get Wireless Interface Details](#get_wireless_interface)
- [Get Actual Wi-Fi Channel and Runtime Status](#get_wireless_interface_status)
- [Remove Wireless Interface](#remove_wireless_interface)
- [Enable Wireless Interface](#enable_wireless_interface)
- [Disable Wireless Interface](#disable_wireless_interface)
- [Scan for Nearby Wireless Networks](#scan_wireless_networks)
- [Survey Modern Wi-Fi Channel Load (Disruptive)](#scan_wifi_channels)
- [Get Wireless Registration Table (Connected Clients)](#get_wireless_registration_table)
- [List Wi-Fi Radios and Hardware Capabilities](#list_wifi_radios)
- [Check Wireless Support and Detected Interface Type](#check_wireless_support)
- [Create a Wi-Fi Security Profile](#create_wireless_security_profile)
- [List Wi-Fi Security Profiles (Modern and Legacy)](#list_wireless_security_profiles)
- [Get Wi-Fi Security Profile (Modern and Legacy)](#get_wireless_security_profile)
- [Remove a Wi-Fi Security Profile](#remove_wireless_security_profile)
- [Assign a Wi-Fi Security Profile](#set_wireless_security_profile)
- [Add a Wi-Fi Access Rule](#create_wireless_access_list)
- [List Wi-Fi Access Rules](#list_wireless_access_list)
- [Remove a Wi-Fi Access Rule](#remove_wireless_access_list_entry)
- [Update Wireless Interface Settings](#update_wireless_interface)
- [List Wi-Fi Regulatory Countries](#list_wifi_countries)
- [Read Wi-Fi radio regulatory ranges](#get_wifi_radio_reg_info)
- [Read legacy wireless country and channel information](#get_legacy_wireless_info)
- [Test legacy wireless alignment audio](#test_wireless_alignment_audio)
- [Measure legacy wireless processing counters](#measure_legacy_radio_counters)
- [Measure load on the current legacy wireless channel](#measure_legacy_channel_load)
- [Save one local header sample from an isolated test radio](#save_lab_radio_headers)

## inspect_wifi_radio

**Inspect effective WiFi settings and passive radio metrics** · Risk: **read**

RouterOS 7.15+ /interface wifi. Read the effective inherited channel and security settings for one interface, monitor once and report anonymous registration metrics. No scan or changes. For legacy radios use get_wireless_interface_status. Use list_wireless_access_list separately for access policy.

| Parameter   | Required | Definition                        |
| ----------- | -------- | --------------------------------- |
| `interface` | Yes      | `{"type":"string","minLength":1}` |

## create_wireless_interface

**Create Wireless Interface** · Risk: **write**

Creates a wireless interface (`/interface wifi`, `/interface wifiwave2`, `/interface wireless`, or `/interface wlan` — auto-detected per device). Use to add a new AP or station interface to the device. Modern Wi-Fi maps configuration, security and channel settings. Provide master_interface for a virtual AP. The legacy driver also requires radio_name (e.g. `wlan1`) and optionally accepts mode (default `ap-bridge`), frequency, band, channel_width, and security_profile. To modify an existing interface use update_wireless_interface; to see current interfaces use list_wireless_interfaces. Returns the created interface's full detail print including its `.id`.

| Parameter                | Required | Definition                                                                                                                                                                                       |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `master_interface`       | No       | Parent radio for a virtual Wi-Fi interface `{"type":"string","pattern":"^\\S+$"}`                                                                                                                |
| `name`                   | Yes      | Name for the new wireless interface (no spaces). `{"type":"string","pattern":"^\\S+$"}`                                                                                                          |
| `ssid`                   | No       | `{"type":"string"}`                                                                                                                                                                              |
| `datapath_batman_adv`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                |
| `disabled`               | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                             |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                              |
| `radio_name`             | No       | Required for legacy wireless systems, e.g. 'wlan1' `{"type":"string"}`                                                                                                                           |
| `mode`                   | No       | `{"type":"string","enum":["ap","ap-bridge","bridge","station","station-pseudobridge","station-bridge","station-wds","ap-bridge-wds","alignment-only"]}`                                          |
| `frequency`              | No       | `{"type":"string"}`                                                                                                                                                                              |
| `band`                   | No       | `{"type":"string","enum":["2ghz-ax","5ghz-ax","6ghz-ax","2ghz-be","5ghz-be","6ghz-be","2ghz-b","2ghz-b/g","2ghz-b/g/n","5ghz-a","5ghz-a/n","5ghz-a/n/ac","2ghz-g","2ghz-n","5ghz-n","5ghz-ac"]}` |
| `channel_width`          | No       | `{"type":"string","enum":["20mhz","40mhz","80mhz","160mhz","20/40mhz-eC","20/40mhz-Ce"]}`                                                                                                        |
| `security_profile`       | No       | `{"type":"string"}`                                                                                                                                                                              |
| `mtu`                    | No       | Interface MTU in bytes `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                         |
| `arp`                    | No       | ARP mode for the interface `{"type":"string","enum":["disabled","enabled","proxy-arp","reply-only","local-proxy-arp"]}`                                                                          |
| `hide_ssid`              | No       | do not broadcast the SSID in beacons (AP modes) `{"type":"boolean"}`                                                                                                                             |
| `wireless_protocol`      | No       | Legacy: wireless protocol, e.g. '802.11', 'nv2', 'nstreme' `{"type":"string"}`                                                                                                                   |
| `scan_list`              | No       | Legacy: frequencies/ranges to scan (e.g. 'default' or '5180-5320') `{"type":"string"}`                                                                                                           |
| `frequency_mode`         | No       | Legacy: regulatory frequency mode `{"type":"string","enum":["manual-txpower","regulatory-domain","superchannel"]}`                                                                               |
| `country`                | No       | regulatory country setting (e.g. 'united states') `{"type":"string"}`                                                                                                                            |
| `antenna_gain`           | No       | antenna gain in dBi used for tx-power calculations `{"type":"integer","minimum":0,"maximum":50}`                                                                                                 |
| `wds_mode`               | No       | Legacy: WDS mode `{"type":"string","enum":["disabled","dynamic","dynamic-mesh","static","static-mesh"]}`                                                                                         |
| `wds_default_bridge`     | No       | Legacy: bridge that dynamic WDS interfaces are added to `{"type":"string"}`                                                                                                                      |
| `default_authentication` | No       | Legacy: allow clients not in the access-list to authenticate `{"type":"boolean"}`                                                                                                                |
| `default_forwarding`     | No       | Legacy: allow client-to-client forwarding by default `{"type":"boolean"}`                                                                                                                        |
| `tx_power`               | No       | manual transmit power in dBm `{"type":"integer","minimum":-30,"maximum":40}`                                                                                                                     |
| `tx_power_mode`          | No       | Legacy: how tx-power is determined `{"type":"string","enum":["default","card-rates","all-rates-fixed","manual-table"]}`                                                                          |
| `distance`               | No       | link distance ('dynamic', 'indoors', or a km value) `{"type":"string"}`                                                                                                                          |
| `disconnect_timeout`     | No       | Legacy: time before a non-responding client is disconnected `{"type":"string"}`                                                                                                                  |

## list_wireless_interfaces

**List Wireless Interfaces** · Risk: **read**

Lists all wireless interfaces (`/interface wifi`, `/interface wifiwave2`, `/interface wireless`, `/interface wlan`) — probes every supported command path and aggregates results. Returns detail including SSID, security/authentication types and configured channel settings, with secrets redacted. Filters by name_filter (RouterOS regular expression), disabled_only, or running_only. Configured frequencies are NOT proof of the current operating channel; use get_wireless_interface_status. For full property detail on a single interface use get_wireless_interface; to see currently connected clients use get_wireless_registration_table. Falls back to `/interface print` with debugging info when no wireless interfaces match, to help identify the correct path on the device.

| Parameter       | Required | Definition                           |
| --------------- | -------- | ------------------------------------ |
| `name_filter`   | No       | `{"type":"string"}`                  |
| `disabled_only` | No       | `{"default":false,"type":"boolean"}` |
| `running_only`  | No       | `{"default":false,"type":"boolean"}` |

## get_wireless_interface

**Get Wireless Interface Details** · Risk: **read**

Retrieves the full detail of one named wireless interface (`<auto-detected path> print detail where name=...`), probing `/interface wifi`, `/interface wifiwave2`, `/interface wireless`, and `/interface wlan` in order. Use to inspect SSID, security.authentication-types (allowed WPA2/WPA3 methods), profile references, country and channel settings. On modern Wi-Fi since RouterOS 7.15 print detail includes inherited values; on older releases also read actual-configuration. Allowed authentication types do not prove which method a client negotiated; missing values do not prove an open network. For the ACTUAL operating channel use get_wireless_interface_status, not the configured frequency list. Secrets are redacted.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}` |

## get_wireless_interface_status

**Get Actual Wi-Fi Channel and Runtime Status** · Risk: **read**

Reads one non-disruptive runtime snapshot (`<auto-detected Wi-Fi path> monitor <interface> once`). Supports modern /interface wifi, older wifiwave2 and legacy wireless. Returns actual channel/frequency/width, state and radio statistics when reported by the driver; disabled/inactive radios may not have a current channel. Does NOT scan, disconnect clients or change settings. Pair with get_wireless_interface and get_wireless_security_profile for SSID and configured WPA2/WPA3 security; never invent unavailable runtime fields.

| Parameter   | Required | Definition                        |
| ----------- | -------- | --------------------------------- |
| `interface` | Yes      | `{"type":"string","minLength":1}` |

## remove_wireless_interface

**Remove Wireless Interface** · Risk: **destructive**

Permanently deletes a named wireless interface (`<auto-detected path> remove [find name=...]`). Verifies the interface exists first (count-only check) and returns an error if not found. This action is irreversible — to keep the interface but stop traffic use disable_wireless_interface; for property changes only use update_wireless_interface.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## enable_wireless_interface

**Enable Wireless Interface** · Risk: **write-idempotent**

Enables a named wireless interface that is currently disabled (`<auto-detected path> enable [find name=...]`). Idempotent — safe to call on an already-enabled interface. For the reverse operation use disable_wireless_interface; to change other settings at the same time use update_wireless_interface. Obtain the interface name from list_wireless_interfaces.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_wireless_interface

**Disable Wireless Interface** · Risk: **write-idempotent**

Disables a named wireless interface without removing it (`<auto-detected path> disable [find name=...]`). Idempotent — safe to call on an already-disabled interface. For the reverse operation use enable_wireless_interface; to delete the interface permanently use remove_wireless_interface. Obtain the interface name from list_wireless_interfaces.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## scan_wireless_networks

**Scan for Nearby Wireless Networks** · Risk: **write**

Scans for visible nearby wireless networks/SSIDs/APs in range (`<auto-detected path> scan <interface> duration=<n>`). DISRUPTIVE: scanning can temporarily disconnect clients. Requires explicit user approval (confirm=true). Use to discover external networks — not to list connected clients or read the actual channel without disruption. For non-disruptive current-channel evidence use get_wireless_interface_status; for modern RF channel load use scan_wifi_channels. For currently associated client stations use get_wireless_registration_table instead. `interface` is the local wireless interface name to scan from (e.g. `wlan1`); `duration` is scan time in seconds (default 5). Returns raw scan output from the device.

| Parameter   | Required | Definition                                                                                                |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `interface` | Yes      | `{"type":"string","minLength":1}`                                                                         |
| `duration`  | No       | `{"default":5,"type":"integer","minimum":1,"maximum":30}`                                                 |
| `confirm`   | No       | Explicit user approval for a scan that can disconnect Wi-Fi clients. `{"default":false,"type":"boolean"}` |

## scan_wifi_channels

**Survey Modern Wi-Fi Channel Load (Disruptive)** · Risk: **write**

Runs a bounded /interface wifi (or wifiwave2) frequency-scan to measure channel load, networks, noise floor and signal levels. Modern Wi-Fi equivalent of a legacy frequency survey, NOT /interface wireless frequency-monitor. DISCONNECTS associated clients/station during the scan; obtain explicit user approval and set confirm=true. Runs once as a router-owned background job so temporary SSH loss does not stop the scan; retries only result reads for up to duration + 60 seconds. Never use during a strictly read-only/non-disruptive audit; get_wireless_interface_status reads the current channel safely. Captures results through unique temporary report/status files (requires file/test permissions), then removes them after recovery; on timeout reports their paths for later retrieval. Does not auto-tune or modify configuration, and never automatically retries a disruptive scan; frequency-scan availability depends on RouterOS/driver.

| Parameter   | Required | Definition                                                                                           |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `interface` | Yes      | `{"type":"string","minLength":1}`                                                                    |
| `duration`  | No       | `{"default":5,"type":"integer","minimum":1,"maximum":30}`                                            |
| `confirm`   | No       | Explicit user approval to temporarily disconnect Wi-Fi clients. `{"default":false,"type":"boolean"}` |

## get_wireless_registration_table

**Get Wireless Registration Table (Connected Clients)** · Risk: **read**

Retrieves the wireless registration table — the list of client stations currently associated to this AP (`<auto-detected path> registration-table print detail|stats [where interface=...]`). Each row is an actively connected wireless client with its MAC address, signal strength, auth type, band, and when `stats=true` (default false) live TX/RX link rates, packet/byte counters and throughput. To discover nearby external APs/SSIDs instead use scan_wireless_networks. Optionally filter by interface name; omit to return all clients across all wireless interfaces.

| Parameter   | Required | Definition                                                                                                                                                                   |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface` | No       | `{"type":"string"}`                                                                                                                                                          |
| `stats`     | No       | When true, prints live per-client TX/RX rates, packet/byte counters, and throughput (`print stats`); when false, prints `print detail`. `{"default":false,"type":"boolean"}` |

## list_wifi_radios

**List Wi-Fi Radios and Hardware Capabilities** · Risk: **read**

Lists local and CAPsMAN Wi-Fi radios (`/interface wifi radio print detail` or `/interface wifiwave2 radio print detail`), showing radio MAC, assigned interface, hardware chipset, TX/RX chains, supported bands/widths, min-antenna-gain, current regulatory country, allowed channels, and max regulatory TX power (`current-max-reg-power`). Optionally filter by `interface` name. Modern RouterOS v7 Wi-Fi stack only; read-only and non-disruptive.

| Parameter   | Required | Definition                                                                                                      |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `interface` | No       | Optional Wi-Fi interface name to filter radios (e.g. 'wifi 5GHz' or 'wifi1'). `{"type":"string","minLength":1}` |

## check_wireless_support

**Check Wireless Support and Detected Interface Type** · Risk: **read**

Diagnoses which wireless subsystem the device supports by running `/system resource print`, `/system package print`, `/interface print`, and probing each wireless command path in priority order (`/interface wifi` → `/interface wifiwave2` → `/interface wireless` → `/interface wlan`). Returns RouterOS version, installed packages, all interfaces, and the detected wireless command path. Use this before other wireless tools when the device's wireless capability is unknown, or when wireless tools are returning unsupported/bad-command errors.

No tool-specific parameters.

## create_wireless_security_profile

**Create a Wi-Fi Security Profile** · Risk: **write**

Create a named personal Wi-Fi profile without assigning it. Modern Wi-Fi supports WPA2, WPA3 or mixed PSK. Legacy wireless supports WPA2 only. Use set_wireless_security_profile to assign it.

| Parameter        | Required | Definition                                                                                            |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `name`           | Yes      | `{"type":"string","minLength":1}`                                                                     |
| `passphrase`     | Yes      | 8–63 printable ASCII characters `{"type":"string","minLength":8,"maxLength":63,"pattern":"^[ -~]+$"}` |
| `authentication` | No       | `{"default":"wpa2-psk","type":"string","enum":["wpa2-psk","wpa3-psk","wpa2-psk,wpa3-psk"]}`           |
| `comment`        | No       | `{"type":"string"}`                                                                                   |

## list_wireless_security_profiles

**List Wi-Fi Security Profiles (Modern and Legacy)** · Risk: **read**

Reads modern /interface wifi security (or wifiwave2 security) and legacy /interface wireless security-profiles, auto-detected. Returns authentication-types (allowed WPA2/WPA3 methods), ciphers, management protection, WPS and EAP settings where available. Passwords, passphrases and pre-shared keys are redacted. Profiles are presets, not proof of effective interface settings; pair with get_wireless_interface to see assigned profiles and overrides. Does not modify the router.

No tool-specific parameters.

## get_wireless_security_profile

**Get Wi-Fi Security Profile (Modern and Legacy)** · Risk: **read**

Reads one named modern wifi/wifiwave2 security profile or legacy wireless security-profiles entry. Shows configured WPA2/WPA3 authentication methods, encryption, WPS and management protection where available; secrets are redacted. Use the profile name returned by list_wireless_security_profiles or get_wireless_interface. An interface override takes precedence over a profile; missing authentication fields do not prove an open network.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}` |

## remove_wireless_security_profile

**Remove a Wi-Fi Security Profile** · Risk: **destructive**

Remove one named modern or legacy Wi-Fi security profile after checking direct interface assignments. Detach it from interfaces and configuration presets first. RouterOS may reject referenced profiles.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}` |

## set_wireless_security_profile

**Assign a Wi-Fi Security Profile** · Risk: **write-idempotent**

Assign an existing named security profile to one Wi-Fi or legacy wireless interface. This can disconnect clients. Check effective settings with get_wireless_interface.

| Parameter          | Required | Definition                             |
| ------------------ | -------- | -------------------------------------- |
| `interface_name`   | Yes      | `{"type":"string","pattern":"^\\S+$"}` |
| `security_profile` | Yes      | `{"type":"string","minLength":1}`      |

## create_wireless_access_list

**Add a Wi-Fi Access Rule** · Risk: **write**

Append a MAC-specific accept or reject rule to /interface wifi access-list or legacy wireless. Earlier matches take priority. Omitting interface applies the rule across interfaces. Check list_wireless_access_list first.

| Parameter   | Required | Definition                                                       |
| ----------- | -------- | ---------------------------------------------------------------- |
| `mac`       | Yes      | `{"type":"string","pattern":"^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}` |
| `action`    | Yes      | `{"type":"string","enum":["accept","reject"]}`                   |
| `interface` | No       | `{"type":"string","pattern":"^\\S+$"}`                           |
| `comment`   | No       | `{"type":"string"}`                                              |
| `disabled`  | No       | `{"type":"boolean"}`                                             |

## list_wireless_access_list

**List Wi-Fi Access Rules** · Risk: **read**

List ordered /interface wifi access-list or legacy wireless client access rules with stable IDs. Optional exact MAC and interface filters. This lists configured rules, not connected clients.

| Parameter   | Required | Definition                                                                                                 |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `mac`       | No       | `{"type":"string","pattern":"^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                           |
| `interface` | No       | Exact existing interface name, including embedded spaces `{"type":"string","pattern":"^\\S+(?: +\\S+)*$"}` |

## remove_wireless_access_list_entry

**Remove a Wi-Fi Access Rule** · Risk: **destructive**

Delete one modern or legacy client access rule by its stable .id from list_wireless_access_list. Numeric display positions are not accepted.

| Parameter  | Required | Definition                                     |
| ---------- | -------- | ---------------------------------------------- |
| `entry_id` | Yes      | `{"type":"string","pattern":"^\\*[0-9a-f]+$"}` |

## update_wireless_interface

**Update Wireless Interface Settings** · Risk: **write-idempotent**

Updates settings on an existing named wireless/Wi-Fi interface (`<auto-detected path> set [find name=...] ...`). Supports BOTH modern RouterOS v7 `/interface wifi` (and `wifiwave2`) dotted properties AND legacy `/interface wireless` properties automatically: on modern `/interface wifi`, maps `ssid`, `country`, `tx_power`, `hide_ssid`, `multicast_enhance`, `qos_classifier`, `chains` → `configuration.*`; `frequency`, `band`, `channel_width`, `skip_dfs_channels` → `channel.*`; `authentication_types`, `ft`, `ft_over_ds`, `wps` → `security.*`; `rrm`, `wnm`, `steering_profile` → `steering.*`. Also supports renaming (`new_name`), toggling `disabled`, updating `comment`/`mtu`/`arp`, and unsetting properties via `unset`. Verifies the interface exists before applying; returns 'No updates specified.' if no optional fields are provided. To only enable or disable the interface prefer enable_wireless_interface or disable_wireless_interface; to create a new interface use create_wireless_interface; to delete one use remove_wireless_interface. Returns the updated interface's full detail print (with secrets redacted).

| Parameter                | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unset`                  | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                   | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `new_name`               | No       | Rename the interface to this (no spaces). `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                             |
| `ssid`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `datapath_batman_adv`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `mtu`                    | No       | Interface MTU in bytes `{"type":"integer","minimum":68,"maximum":65535}`                                                                                                                                                                                     |
| `arp`                    | No       | ARP mode for the interface `{"type":"string","enum":["disabled","enabled","proxy-arp","reply-only","local-proxy-arp"]}`                                                                                                                                      |
| `hide_ssid`              | No       | Do not broadcast the SSID in beacons (AP modes; maps to configuration.hide-ssid on v7 wifi) `{"type":"boolean"}`                                                                                                                                             |
| `wireless_protocol`      | No       | Legacy: wireless protocol, e.g. '802.11', 'nv2', 'nstreme' `{"type":"string"}`                                                                                                                                                                               |
| `scan_list`              | No       | Legacy: frequencies/ranges to scan (e.g. 'default' or '5180-5320') `{"type":"string"}`                                                                                                                                                                       |
| `frequency`              | No       | Operating frequency in MHz (e.g. '2437', '5745', or v7 range/list; maps to channel.frequency on v7 wifi) `{"type":"string"}`                                                                                                                                 |
| `band`                   | No       | Band, e.g. '2ghz-ax', '5ghz-ax' (v7 wifi) or '2ghz-b/g/n', '5ghz-a/n/ac' (legacy) `{"type":"string"}`                                                                                                                                                        |
| `channel_width`          | No       | Channel width (maps to channel.width on v7 wifi, channel-width on legacy) `{"type":"string","enum":["20mhz","40mhz","80mhz","160mhz","20/40mhz","20/40mhz-eC","20/40mhz-Ce","20/40/80mhz","20/40/80/160mhz"]}`                                               |
| `skip_dfs_channels`      | No       | Modern v7 wifi: channel.skip-dfs-channels setting `{"type":"string","enum":["disabled","10min-cac","all"]}`                                                                                                                                                  |
| `frequency_mode`         | No       | Legacy: regulatory frequency mode `{"type":"string","enum":["manual-txpower","regulatory-domain","superchannel"]}`                                                                                                                                           |
| `country`                | No       | Regulatory country setting (e.g. 'Taiwan', 'United States'; maps to configuration.country on v7 wifi) `{"type":"string"}`                                                                                                                                    |
| `chains`                 | No       | Modern v7 wifi: TX/RX chain list, e.g. '0,1' (maps to configuration.chains) `{"type":"string"}`                                                                                                                                                              |
| `multicast_enhance`      | No       | Modern v7 wifi: configuration.multicast-enhance (converts multicast to unicast for clients) `{"type":"string","enum":["disabled","enabled"]}`                                                                                                                |
| `qos_classifier`         | No       | Modern v7 wifi: configuration.qos-classifier (WMM QoS mapping) `{"type":"string","enum":["priority","dscp-high-3-bits","dscp-low-3-bits"]}`                                                                                                                  |
| `authentication_types`   | No       | Modern v7 wifi: security.authentication-types, e.g. 'wpa2-psk,wpa3-psk' or 'wpa3-psk' `{"type":"string"}`                                                                                                                                                    |
| `ft`                     | No       | Modern v7 wifi: security.ft (802.11r Fast BSS Transition roaming) `{"type":"boolean"}`                                                                                                                                                                       |
| `ft_over_ds`             | No       | Modern v7 wifi: security.ft-over-ds (802.11r Fast Transition over DS) `{"type":"boolean"}`                                                                                                                                                                   |
| `wps`                    | No       | Modern v7 wifi: security.wps mode `{"type":"string","enum":["disable","push-button","push-button-5s","virtual-push-button-only"]}`                                                                                                                           |
| `rrm`                    | No       | Modern v7 wifi: steering.rrm (802.11k Radio Resource Management) `{"type":"boolean"}`                                                                                                                                                                        |
| `wnm`                    | No       | Modern v7 wifi: steering.wnm (802.11v Wireless Network Management) `{"type":"boolean"}`                                                                                                                                                                      |
| `steering_profile`       | No       | Modern v7 wifi: named steering profile to assign (`steering=<name>`) `{"type":"string"}`                                                                                                                                                                     |
| `antenna_gain`           | No       | Antenna gain in dBi (maps to configuration.antenna-gain on v7 wifi, antenna-gain on legacy) `{"type":"integer","minimum":0,"maximum":50}`                                                                                                                    |
| `wds_mode`               | No       | Legacy: WDS mode `{"type":"string","enum":["disabled","dynamic","dynamic-mesh","static","static-mesh"]}`                                                                                                                                                     |
| `wds_default_bridge`     | No       | Legacy: bridge that dynamic WDS interfaces are added to `{"type":"string"}`                                                                                                                                                                                  |
| `default_authentication` | No       | Legacy: allow clients not in the access-list to authenticate `{"type":"boolean"}`                                                                                                                                                                            |
| `default_forwarding`     | No       | Legacy: allow client-to-client forwarding by default `{"type":"boolean"}`                                                                                                                                                                                    |
| `tx_power`               | No       | Manual transmit power in dBm (maps to configuration.tx-power on v7 wifi, tx-power on legacy) `{"type":"integer","minimum":-30,"maximum":40}`                                                                                                                 |
| `tx_power_mode`          | No       | Legacy: how tx-power is determined `{"type":"string","enum":["default","card-rates","all-rates-fixed","manual-table"]}`                                                                                                                                      |
| `distance`               | No       | Legacy: link distance ('dynamic', 'indoors', or a km value) `{"type":"string"}`                                                                                                                                                                              |
| `disconnect_timeout`     | No       | Legacy: time before a non-responding client is disconnected `{"type":"string"}`                                                                                                                                                                              |
| `security_profile`       | No       | Security profile name (maps to security=<name> on v7 wifi, security-profile=<name> on legacy) `{"type":"string"}`                                                                                                                                            |

## list_wifi_countries

**List Wi-Fi Regulatory Countries** · Risk: **read**

Lists all available regulatory country codes for wireless configuration (`<auto-detected path> country print`). Each entry shows the country name/code and the regulatory constraints it implies (allowed frequencies, max TX power, DFS rules, etc.). Use this to discover valid values before setting a country on a wireless interface.

| Parameter | Required | Definition                                                                      |
| --------- | -------- | ------------------------------------------------------------------------------- |
| `search`  | No       | Optional search string to filter countries by name or code. `{"type":"string"}` |

## get_wifi_radio_reg_info

**Read Wi-Fi radio regulatory ranges** · Risk: **read**

Read the radio frequency ranges for a country on a specific modern Wi-Fi radio. Use list_wifi_radios first. This does not change the country or transmit settings.

| Parameter | Required | Definition                                                                                                                                             |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `radio`   | Yes      | Current radio number or stable ID `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^\\*[0-9a-f]+$"}]}` |
| `country` | Yes      | `{"type":"string","minLength":1,"maxLength":100}`                                                                                                      |

## get_legacy_wireless_info

**Read legacy wireless country and channel information** · Risk: **read**

Read /interface wireless info on legacy drivers. List countries, obtain country limits, hardware capabilities or permitted channel/scan lists. These are configuration lookups and never initiate a live wireless scan. For modern radios use get_wifi_radio_reg_info.

| Parameter        | Required | Definition                                                                                                              |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `topic`          | Yes      | `{"type":"string","enum":["allowed-channels","country-info","hw-info","country-list","scan-list","default-scan-list"]}` |
| `interface`      | No       | Legacy wireless interface `{"type":"string","pattern":"^\\S+$"}`                                                        |
| `country`        | No       | `{"type":"string","minLength":1}`                                                                                       |
| `band`           | No       | `{"type":"string","minLength":1}`                                                                                       |
| `channel_width`  | No       | `{"type":"string","minLength":1}`                                                                                       |
| `antenna_gain`   | No       | `{"type":"integer","minimum":-128,"maximum":127}`                                                                       |
| `dfs_mode`       | No       | `{"type":"string","minLength":1}`                                                                                       |
| `frequency_mode` | No       | `{"type":"string","minLength":1}`                                                                                       |
| `installation`   | No       | `{"type":"string","minLength":1}`                                                                                       |

## test_wireless_alignment_audio

**Test legacy wireless alignment audio** · Risk: **write**

Play one alignment audio test on a legacy wireless device with the wireless-rep package. Sends one numeric test value without changing antenna alignment or starting a scan. Confirm someone onsite expects the sound.

| Parameter              | Required | Definition                                    |
| ---------------------- | -------- | --------------------------------------------- |
| `test_value`           | Yes      | `{"type":"integer","minimum":1,"maximum":10}` |
| `confirm_audible_test` | Yes      | `{"type":"boolean","const":true}`             |

## measure_legacy_radio_counters

**Measure legacy wireless processing counters** · Risk: **dangerous**

Read one aggregate packet-processing sample on your authorized, isolated test radio. Requires headers-only mode, no file, no streaming, a single channel and an empty buffer. This may interrupt the radio and leave header metadata in router memory. No packet data or station lists are returned.

| Parameter            | Required | Definition                                                                                                                                                                        |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm_test_radio` | Yes      | Repeat the isolated test interface .id. `{"type":"string"}`                                                                                                                       |
| `reason`             | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## measure_legacy_channel_load

**Measure load on the current legacy wireless channel** · Risk: **dangerous**

Take one local bandwidth and airtime sample on an authorized legacy test radio. Requires single-channel mode and an enabled interface. May briefly interrupt connectivity. Returns only aggregate utilization and bandwidth from a recognized channel summary. No station list, files, raw output or changes to the channel plan.

| Parameter            | Required | Definition                                                                                                                                                                        |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm_test_radio` | Yes      | Repeat the stable .id of your authorized test radio. `{"type":"string"}`                                                                                                          |
| `reason`             | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## save_lab_radio_headers

**Save one local header sample from an isolated test radio** · Risk: **dangerous**

On a dedicated, isolated bench with exclusive radio access, take one fresh headers-only sample and save it on the router. Requires no streaming, one channel, no file and an empty buffer. Rejects unrelated frames or an existing file. May interrupt the link. Headers contain sensitive metadata. Never downloads data or exports a previous capture.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `basename`       | Yes      | New local file stem beginning with lab-. No path or extension. `{"type":"string","pattern":"^lab-[a-z][a-z0-9-]{0,30}$"}`                                                         |
| `exclusive_lab`  | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `confirm_target` | Yes      | Repeat the isolated radio .id, space and file stem. `{"type":"string"}`                                                                                                           |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
