---
title: "Specialty Hardware & Legacy Menus"
description: "60 GHz wireless (w60g), HWMP+ mesh, serial PPP, LCD, special-login console server, and IP packing (`/interface w60g|mesh|ppp-client|ppp-server`, `/system lcd`, `/special-login`, `/ip packing`)."
---

## Tools

- [Back up or maintain SwOS from RouterOS](#maintain_swos)
- [Configure the PWR-LINE network and coordinator](#configure_powerline_coordinator)
- [Upgrade firmware on one PWR-LINE adapter](#upgrade_powerline_firmware)
- [Identify a RouterBOARD or control its LCD](#control_routerboard_panel)
- [List 60 GHz (w60g) Wireless Interfaces & Stations](#list_w60g_interfaces)
- [List HWMP+ Mesh Interfaces, Ports & FDB](#list_mesh_interfaces)
- [List Serial/Modem PPP Clients & Servers](#list_serial_ppp)
- [Get RouterBOARD LCD Settings & Pages](#get_system_lcd)
- [Update RouterBOARD LCD Settings](#update_system_lcd)
- [List Special Login (Serial Console) Bindings](#list_special_logins)
- [Add Special Login Serial Console Binding](#add_special_login)
- [Remove Special Login Binding](#remove_special_login)
- [List IP Packet Packing Rules](#list_ip_packing)

## maintain_swos

**Back up or maintain SwOS from RouterOS** · Risk: **dangerous**

On a supported dual-boot switch, save SwOS configuration to an unused .config file, load one trusted local backup, rotate the SwOS password, reset SwOS configuration or install the primary SwOS upgrade over the Internet. Download backups before reboot. Load and reset replace settings. Verify a separate backup and recovery access before changes. Omit confirm_target to preview.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"save-config"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.config$"}},"required":["action","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"password"},"new_password":{"type":"string","pattern":"^[!-~]{12,15}$","description":"Use 12 to 15 printable ASCII characters without spaces. Keep the password out of the reason and confirmation."},"recovery_verified":{"type":"boolean","const":true}},"required":["action","new_password","recovery_verified"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"load-config"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.config$"},"recovery_verified":{"type":"boolean","const":true}},"required":["action","file","recovery_verified"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"reset-config"},"recovery_verified":{"type":"boolean","const":true}},"required":["action","recovery_verified"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"upgrade"},"recovery_verified":{"type":"boolean","const":true}},"required":["action","recovery_verified"],"additionalProperties":false}]}` |
| `confirm_target` | No       | Repeat the preview target exactly to proceed. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## configure_powerline_coordinator

**Configure the PWR-LINE network and coordinator** · Risk: **dangerous**

Configure coordinator selection or network credentials on one PWR-LINE interface by stable ID. Provide at most one network key or password. A change can interrupt the powerline link. Verify an independent management route first.

| Parameter                | Required | Definition                                                                                                                                                                        |
| ------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `plc_cco_selection_mode` | No       | `{"type":"string","enum":["auto","always","never"]}`                                                                                                                              |
| `network_key`            | No       | Private PWR-LINE key, 32 hexadecimal characters. `{"type":"string","pattern":"^[A-Fa-f0-9]{32}$"}`                                                                                |
| `network_password`       | No       | Network password instead of network_key. Keep it out of the reason. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\r\\n\\0]+$"}`                                 |
| `confirm_target`         | Yes      | Repeat the stable ID, selection mode if supplied, then network-key or network-password if supplied. Separate with spaces. Never include secret values. `{"type":"string"}`        |
| `reason`                 | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## upgrade_powerline_firmware

**Upgrade firmware on one PWR-LINE adapter** · Risk: **dangerous**

Flash a verified vendor .nvm image and optional .pib file already staged on the router. Verify the exact adapter model, firmware integrity, independent management access and continuous power. An incompatible image or interrupted upgrade can disable the adapter. Omit confirm_target to check the interface, files and command syntax. Never retry automatically.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `firmware_file`     | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\\.[nN][vV][mM]$"}`                                                                                                 |
| `pib_file`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\\.[pP][iI][bB]$"}`                                                                                                 |
| `firmware_verified` | No       | Confirm image integrity and compatibility with the physical adapter. `{"type":"boolean"}`                                                                                         |
| `confirm_target`    | No       | Repeat the preview target exactly to flash the adapter. `{"type":"string"}`                                                                                                       |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## control_routerboard_panel

**Identify a RouterBOARD or control its LCD** · Risk: **dangerous**

Blink a device LED for up to a minute, beep for up to five seconds, switch the LCD screen or backlight, select an LCD interface by ID, start touchscreen calibration or save a new LCD screenshot. Verify local access and privacy. Omit confirm_action for a preview.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"/beep"},"as_value":{"description":"Return [] when accepted. Verify the sound locally.","type":"boolean"},"frequency":{"type":"integer","minimum":20,"maximum":20000},"length_ms":{"type":"integer","minimum":1,"maximum":5000}},"required":["action","frequency","length_ms"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"/blink"},"duration_seconds":{"type":"integer","minimum":1,"maximum":60}},"required":["action","duration_seconds"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"/lcd/backlight"},"state":{"type":"string","enum":["on","off"]}},"required":["action","state"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"/lcd/recalibrate"}},"required":["action"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"/lcd/show"},"screen":{"type":"string","enum":["main-menu","interfaces","stats","stat-slideshow","informative-slideshow","log","stats-all","wireless-info"]}},"required":["action","screen"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"/lcd/take-screenshot"},"file_name":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.bmp$"}},"required":["action","file_name"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","enum":["/lcd/interface/default-wireless","/lcd/interface/display"]},"id":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}},"required":["action","id"],"additionalProperties":false}]}` |
| `confirm_action` | No       | Repeat the action path after checking the physical device and displayed information. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## list_w60g_interfaces

**List 60 GHz (w60g) Wireless Interfaces & Stations** · Risk: **read**

Lists 60 GHz wireless interfaces (`/interface w60g print detail`), stations, and optional live alignment/signal monitor (`/interface w60g monitor ... once`).

| Parameter      | Required | Definition                                                                      |
| -------------- | -------- | ------------------------------------------------------------------------------- |
| `monitor_name` | No       | Optional w60g interface name to read live RSSI/MCS/distance `{"type":"string"}` |

## list_mesh_interfaces

**List HWMP+ Mesh Interfaces, Ports & FDB** · Risk: **read**

Lists HWMP+ mesh interfaces (`/interface mesh print detail`), mesh ports, and forwarding database.

No tool-specific parameters.

## list_serial_ppp

**List Serial/Modem PPP Clients & Servers** · Risk: **read**

List serial PPP clients and servers with stable IDs, interface state, ports, channels and public settings. Use a client ID with inspect_lte_modem and interface_type=ppp-client for signal or firmware queries.

No tool-specific parameters.

## get_system_lcd

**Get RouterBOARD LCD Settings & Pages** · Risk: **read**

Reads front-panel touchscreen LCD settings and pages (`/lcd print`, `/lcd interface pages print`, legacy /system lcd fallback).

No tool-specific parameters.

## update_system_lcd

**Update RouterBOARD LCD Settings** · Risk: **write-idempotent**

Configures front-panel LCD settings (`/lcd set` or legacy `/system lcd set`). Send the PIN separately. To hide it on the device, include hide_pin_number=true.

| Parameter           | Required | Definition                                                 |
| ------------------- | -------- | ---------------------------------------------------------- |
| `enabled`           | No       | `{"type":"boolean"}`                                       |
| `read_only_mode`    | No       | `{"type":"boolean"}`                                       |
| `backlight_timeout` | No       | e.g. '30m' or 'never' `{"type":"string"}`                  |
| `pin`               | No       | LCD PIN for /lcd pin set `{"type":"string","minLength":1}` |
| `hide_pin_number`   | No       | Hide the PIN on modern LCDs `{"type":"boolean"}`           |

## list_special_logins

**List Special Login (Serial Console) Bindings** · Risk: **read**

Lists `/special-login print detail` mappings that attach specific users directly to serial ports (for out-of-band console servers via `/system serial-terminal`).

No tool-specific parameters.

## add_special_login

**Add Special Login Serial Console Binding** · Risk: **write**

Binds a RouterOS user to a serial port (`/special-login add`) so logging in as that user opens `/system serial-terminal` directly on the target port. Copy an existing binding by stable ID from list_special_logins. Supply the destination user and port explicitly.

| Parameter   | Required | Definition                                                                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `channel`   | No       | Zero-based channel available on this port. `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                     |
| `user`      | Yes      | Existing RouterOS username `{"type":"string","minLength":1}`                                                                                                         |
| `port`      | Yes      | Serial port name, e.g. 'serial0' or 'usb1' `{"type":"string","minLength":1}`                                                                                         |
| `disabled`  | No       | `{"type":"boolean"}`                                                                                                                                                 |

## remove_special_login

**Remove Special Login Binding** · Risk: **destructive**

Remove one serial binding for a user. Supply its stable id from list_special_logins when the user has several bindings. Checks the user before removal and verifies the row is gone.

| Parameter | Required | Definition                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------- |
| `user`    | Yes      | `{"type":"string","minLength":1}`                                                 |
| `id`      | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## list_ip_packing

**List IP Packet Packing Rules** · Risk: **read**

Lists MikroTik IP packet aggregation/packing settings (`/ip packing print detail`) used on wireless links.

No tool-specific parameters.
