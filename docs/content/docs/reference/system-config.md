---
title: "System Config"
description: "Console, LEDs, license, note, NTP server, password, ports, regulatory, reset, special-login, watchdog."
---

## Tools

- [List System Console Sessions](#list_system_console)
- [List LED Triggers](#list_leds)
- [Get Global LED Settings](#get_leds_settings)
- [Set Global LED Settings](#set_leds_settings)
- [Get RouterOS License](#get_license)
- [Get System Login Note](#get_note)
- [Set System Login Note](#set_note)
- [Get Built-In NTP Server Configuration](#get_ntp_server)
- [Configure Built-In NTP Server](#set_ntp_server)
- [Change Current User Password](#change_password)
- [List Serial Ports](#list_ports)
- [Prepare a Serial Session or Write to a Serial Port](#use_serial_terminal)
- [Get Serial Port Details](#get_port)
- [Configure Serial Port Settings](#set_port)
- [Get Wireless Regulatory / Country Settings](#get_regulatory)
- [Factory Reset Device Configuration](#reset_configuration)
- [List Special Login Entries](#list_special_login)
- [Get Watchdog Configuration](#get_watchdog)
- [Configure Watchdog Timer](#set_watchdog)

## list_system_console

**List System Console Sessions** · Risk: **read**

Lists console sessions and virtual terminal entries (`/system console`). Use to see which physical or virtual consoles are registered on the device. For auto-login rules tied to a console port use `list_special_login`; for physical serial port line settings use `list_ports`. Returns all console entries or a message when none are configured.

No tool-specific parameters.

## list_leds

**List LED Triggers** · Risk: **read**

Lists all hardware LED entries and their configured trigger types (`/system leds`). Use to see per-LED assignments (interface-activity, wireless-signal, etc.). For the global all-LEDs-off (dark-mode) schedule use `get_leds_settings`. Returns each LED's name, type, and trigger settings.

No tool-specific parameters.

## get_leds_settings

**Get Global LED Settings** · Risk: **read**

Reads the global LED behaviour settings (`/system leds settings`). Use to check the dark-mode schedule (all-leds-off). For per-LED trigger assignments use `list_leds`; to change this setting use `set_leds_settings`. Returns the current all-leds-off value.

No tool-specific parameters.

## set_leds_settings

**Set Global LED Settings** · Risk: **write-idempotent**

Writes the global LED behaviour settings (`/system leds settings set`). Use to enable dark mode by scheduling all LEDs off. For per-LED trigger assignments use `list_leds`; to read current settings use `get_leds_settings`. Accepts `all_leds_off`: `never` | `immediate` | `after-1h` | `after-1min`. Returns the updated settings on success.

| Parameter      | Required | Definition                                                                                                     |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `all_leds_off` | No       | When to turn all LEDs off (dark mode) `{"type":"string","enum":["never","immediate","after-1h","after-1min"]}` |

## get_license

**Get RouterOS License** · Risk: **read**

Reads the RouterOS software license details (`/system license`). Use to check the license level and expiry — on CHR shows the level (free/P1/P10/etc.) and deadline; on RouterBOARD hardware the menu may be absent. For general system identity or resource info use the system identity/resource tools. Returns license info, or a friendly unavailable message on unsupported hardware.

No tool-specific parameters.

## get_note

**Get System Login Note** · Risk: **read**

Reads the system-wide login banner text (`/system note`). Use to retrieve the message shown to all users at login. To change the note use `set_note`. Returns the note text and the show-at-login flag.

No tool-specific parameters.

## set_note

**Set System Login Note** · Risk: **write-idempotent**

Writes the system-wide login banner text (`/system note set`). Use to set or clear the message displayed to users at login. To read the current note use `get_note`. Accepts optional `note` (text string) and `show_at_login` (boolean). Verifies the requested text and visibility without returning the note.

| Parameter           | Required | Definition                                                                                                             |
| ------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `show_at_cli_login` | No       | Expose the note to unauthenticated clients before the Telnet login prompt. Never include secrets. `{"type":"boolean"}` |
| `note`              | No       | Text to display. Use an empty string to clear the note or omit it to keep the current text. `{"type":"string"}`        |
| `show_at_login`     | No       | Show the note on login `{"type":"boolean"}`                                                                            |

## get_ntp_server

**Get Built-In NTP Server Configuration** · Risk: **read**

Reads the device's built-in NTP _server_ configuration (`/system ntp server`, RouterOS 7+). Use to check whether the router is advertising time to LAN clients via broadcast/multicast/manycast. This tool reads the local NTP _server_ role; for the NTP _client_ (upstream time sources) use the NTP client tools in the system module. Falls back with a friendly message on RouterOS 6 where this menu is absent. Returns server enabled state and mode flags.

No tool-specific parameters.

## set_ntp_server

**Configure Built-In NTP Server** · Risk: **write-idempotent**

Writes the device's built-in NTP _server_ settings (`/system ntp server set`, RouterOS 7+). Use to enable the router as a time server for LAN clients via broadcast, multicast, or manycast. This tool configures the local NTP _server_ role; to set upstream NTP _client_ sources use the NTP client tools in the system module. Accepts `enabled`, `broadcast`, `multicast`, `manycast` (booleans) and `broadcast_address` (string). Returns the updated server configuration on success.

| Parameter             | Required | Definition                                                                                                                                                                                                         |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auth_key`            | No       | Existing NTP key ID (1-65535) or none. Never supply the secret value. `{"anyOf":[{"type":"string","const":"none"},{"type":"integer","minimum":1,"maximum":65535},{"type":"string","pattern":"^[1-9]\\d{0,4}$"}]}`  |
| `vrf`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                  |
| `enabled`             | No       | Enable or disable the NTP server `{"type":"boolean"}`                                                                                                                                                              |
| `broadcast`           | No       | `{"type":"boolean"}`                                                                                                                                                                                               |
| `multicast`           | No       | `{"type":"boolean"}`                                                                                                                                                                                               |
| `manycast`            | No       | `{"type":"boolean"}`                                                                                                                                                                                               |
| `broadcast_addresses` | No       | `{"minItems":1,"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}` |
| `broadcast_address`   | No       | IPv4 broadcast address or comma-separated list. Omit when using broadcast_addresses. `{"type":"string","minLength":1}`                                                                                             |
| `use_local_clock`     | No       | Serve time from the device's local clock as reference `{"type":"boolean"}`                                                                                                                                         |
| `local_clock_stratum` | No       | Stratum advertised when using the local clock (1-16) `{"type":"integer","minimum":1,"maximum":16}`                                                                                                                 |

## change_password

**Change Current User Password** · Risk: **write**

Changes the password of the currently authenticated user (`/password`). Supply old_password and new_password. RouterOS confirmation repeats new_password automatically. The response omits both credentials. Update any stored connection password separately before reconnecting. If the result is uncertain, verify account access before another change.

| Parameter      | Required | Definition                                                                                                              |
| -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `old_password` | Yes      | The current password `{"type":"string"}`                                                                                |
| `new_password` | Yes      | The new password to set `{"type":"string"}`                                                                             |
| `as_value`     | No       | Return the native empty receipt [] after RouterOS accepts the change. Does not verify a new login. `{"type":"boolean"}` |

## list_ports

**List Serial Ports** · Risk: **read**

Lists the physical serial ports registered on the device (`/port print`). Use to discover available serial ports and their current line settings before reconfiguring. For auto-login rules tied to a serial port use `list_special_login`; for console session entries use `list_system_console`. Use name_filter for a partial name match and show_ids for stable port IDs. Returns port entries or an empty message when none match.

| Parameter     | Required | Definition                                  |
| ------------- | -------- | ------------------------------------------- |
| `show_ids`    | No       | `{"type":"boolean"}`                        |
| `name_filter` | No       | Partial port name match `{"type":"string"}` |

## use_serial_terminal

**Prepare a Serial Session or Write to a Serial Port** · Risk: **dangerous**

Check /system serial-terminal port and channel availability. Omit write to get the interactive command for this router's Shell. With write, preview one exact text transmission to an attached peripheral. Confirm only after verifying the physical target and text. No newline is added. Never send secrets. Requires SSH outside Safe Mode. Serial output cannot be rolled back. Do not retry an uncertain result.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`           | Yes      | Exact port name from list_ports. `{"type":"string","minLength":1,"maxLength":128}`                                                                                                |
| `channel`        | No       | Zero-based serial channel. `{"default":0,"type":"integer","minimum":0,"maximum":4294967295}`                                                                                      |
| `write`          | No       | Exact non-secret UTF-8 text up to 1024 bytes, including any required line ending. `{"type":"string","minLength":1,"maxLength":1024}`                                              |
| `confirm_target` | No       | Repeat the confirmation from the write preview for this router, port, channel and text. `{"type":"string"}`                                                                       |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## get_port

**Get Serial Port Details** · Risk: **read**

Read one serial port by name or stable number from list_ports with show_ids. Omit value_name for full detail. For /port get select one value_name and optionally request as_string or as_string_value.

| Parameter         | Required | Definition                                                                                                                                                                    |
| ----------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`            | No       | Serial port name, e.g. serial0 `{"type":"string","minLength":1}`                                                                                                              |
| `number`          | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                             |
| `value_name`      | No       | `{"type":"string","enum":["about","baud-rate","channels","data-bits","device","flow-control","inactive","latency-timer","line-state","name","parity","stop-bits","used-by"]}` |
| `as_string`       | No       | `{"type":"boolean"}`                                                                                                                                                          |
| `as_string_value` | No       | `{"type":"boolean"}`                                                                                                                                                          |

## set_port

**Configure Serial Port Settings** · Risk: **write-idempotent**

Set one serial port by current name or stable numbers ID from list_ports with show_ids. Use new_name to rename. Choose hardware-supported line settings. A speed change may interrupt serial console access. Only FTDI adapters support latency_timer.

| Parameter       | Required | Definition                                                                                                                                                                                                                                                                         |
| --------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                  |
| `numbers`       | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                  |
| `new_name`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                  |
| `latency_timer` | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                                                                                                                     |
| `unset`         | No       | `{"maxItems":1,"type":"array","items":{"type":"string","enum":["latency-timer","latency_timer"]}}`                                                                                                                                                                                 |
| `rts`           | No       | `{"type":"string","enum":["off","on"]}`                                                                                                                                                                                                                                            |
| `dtr`           | No       | `{"type":"string","enum":["off","on"]}`                                                                                                                                                                                                                                            |
| `baud_rate`     | No       | `{"type":"string","enum":["50","75","110","134","150","200","300","600","1200","1800","2400","4800","9600","19200","38400","57600","115200","230400","460800","500000","576000","921600","1000000","1152000","1500000","2000000","2500000","3000000","3500000","4000000","auto"]}` |
| `data_bits`     | No       | `{"type":"integer","minimum":7,"maximum":8}`                                                                                                                                                                                                                                       |
| `parity`        | No       | `{"type":"string","enum":["none","odd","even"]}`                                                                                                                                                                                                                                   |
| `stop_bits`     | No       | `{"type":"integer","minimum":1,"maximum":2}`                                                                                                                                                                                                                                       |
| `flow_control`  | No       | `{"type":"string","enum":["none","hardware","xon-xoff"]}`                                                                                                                                                                                                                          |

## get_regulatory

**Get Wireless Regulatory / Country Settings** · Risk: **read**

Reads wireless radio country and regulatory domain settings (`/interface wifi radio print`). Use to check which country code and regulatory profile the Wi-Fi radios are operating under (requires the wifiwave2 package — RouterOS 7). RouterOS has no `/system regulatory` menu; the country/regulatory data lives on the radio interface. Returns regulatory/country info per radio, or a not-available message when no wifiwave2 interface is present or a legacy wireless package is installed.

No tool-specific parameters.

## reset_configuration

**Factory Reset Device Configuration** · Risk: **dangerous**

Sends a factory-reset command to the device (`/system reset-configuration`). Use ONLY to wipe the configuration and reboot or power off — the SSH connection will drop immediately after and all config will be lost. Requires `confirm=true`; without it the command is blocked. Optional: `keep_users` (preserve user accounts), `no_defaults` (skip loading default config), `skip_backup` (skip automatic pre-reset backup), `caps_mode` (reset into CAPsMAN-managed CAP mode), `run_after_reset` (script to execute post-reboot). This operation is irreversible — there is no undo.

| Parameter                              | Required | Definition                                                                                                                                                                        |
| -------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirm`                              | Yes      | Must be true to actually ERASE the configuration `{"type":"boolean"}`                                                                                                             |
| `keep_users`                           | No       | Keep existing user accounts after reset `{"type":"boolean"}`                                                                                                                      |
| `keep_apps`                            | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `wps_sync_mode`                        | No       | Only on devices supporting WPS sync `{"type":"boolean"}`                                                                                                                          |
| `force_v6_to_v7_configuration_upgrade` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `shutdown`                             | No       | Power off after reset. Requires an external power-on. `{"type":"boolean"}`                                                                                                        |
| `no_defaults`                          | No       | Do not load the default configuration `{"type":"boolean"}`                                                                                                                        |
| `skip_backup`                          | No       | Skip the automatic backup before reset `{"type":"boolean"}`                                                                                                                       |
| `caps_mode`                            | No       | Reset into CAPsMAN-managed CAP mode instead of standalone `{"type":"boolean"}`                                                                                                    |
| `run_after_reset`                      | No       | Script file to run after reset `{"type":"string"}`                                                                                                                                |
| `reason`                               | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## list_special_login

**List Special Login Entries** · Risk: **read**

Compatibility alias of list_special_logins. Lists special-login entries (`/special-login`). Shows stable IDs for bindings that open a serial terminal after the user logs in. For general console session entries use `list_system_console`; for serial port line settings use `list_ports`. Returns entries or a not-available message on hardware that lacks this feature.

No tool-specific parameters.

## get_watchdog

**Get Watchdog Configuration** · Risk: **read**

Reads the hardware/software watchdog timer settings (`/system watchdog`). Use to check whether the watchdog is enabled, which address it pings to detect hangs, and how the supout diagnostic report is configured. To change watchdog settings use `set_watchdog`. Returns the current watchdog configuration.

No tool-specific parameters.

## set_watchdog

**Configure Watchdog Timer** · Risk: **write-idempotent**

Writes the hardware/software watchdog timer settings (`/system watchdog set`). The software timer handles an unresponsive system. Six failed pings can trigger repeated reboots independently. Use watch_address=none to stop ping monitoring. Read get_watchdog first. Use ping_start_after_boot or its legacy alias no_ping_delay. Other options include `automatic_supout` (generate diagnostic file on crash), `auto_send_supout` (email the diagnostic). Returns the updated watchdog configuration on success.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send_email_from`       | No       | Empty clears the sender override. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `send_email_to`         | No       | Trusted recipient for support files. Empty clears the address. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                               |
| `send_smtp_server`      | No       | Empty clears the server override. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `watchdog_timer`        | No       | Enable the timer for system hangs `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `watch_address`         | No       | Use a single IPv4 or IPv6 address (optional %interface) or none. Six failed pings can trigger repeated reboots. `{"anyOf":[{"type":"string","const":"none"},{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","pattern":"^[^,\\p{Cc}]+$","description":"One IPv6 address, optionally scoped to an interface, e.g. fe80::1%ether3."}]}` |
| `ping_timeout`          | No       | Time for six watchdog pings. Use whole seconds from 10s to 10m. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                              |
| `ping_start_after_boot` | No       | Delay after boot before pinging. Use 0..42949672950ms in 10ms increments. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                    |
| `no_ping_delay`         | No       | Legacy alias for ping_start_after_boot. Use 10ms increments. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                 |
| `automatic_supout`      | No       | Generate a supout.rif on software failure `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `auto_send_supout`      | No       | Email the generated supout.rif `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                              |
