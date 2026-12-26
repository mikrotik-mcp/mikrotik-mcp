---
title: "Specialty Hardware & Legacy Menus"
description: "60 GHz wireless (w60g), HWMP+ mesh, serial PPP, LCD, special-login console server, and IP packing (`/interface w60g|mesh|ppp-client|ppp-server`, `/system lcd`, `/special-login`, `/ip packing`)."
---

## Tools

- [List 60 GHz (w60g) Wireless Interfaces & Stations](#list_w60g_interfaces)
- [List HWMP+ Mesh Interfaces, Ports & FDB](#list_mesh_interfaces)
- [List Serial/Modem PPP Clients & Servers](#list_serial_ppp)
- [Get RouterBOARD LCD Settings & Pages](#get_system_lcd)
- [Update RouterBOARD LCD Settings](#update_system_lcd)
- [List Special Login (Serial Console) Bindings](#list_special_logins)
- [Add Special Login Serial Console Binding](#add_special_login)
- [Remove Special Login Binding](#remove_special_login)
- [List IP Packet Packing Rules](#list_ip_packing)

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

Lists dial-up / USB-modem PPP client and server interfaces (`/interface ppp-client print detail`, `/interface ppp-server print detail`).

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

Binds a RouterOS user to a serial port (`/special-login add`) so logging in as that user opens `/system serial-terminal` directly on the target port.

| Parameter  | Required | Definition                                                     |
| ---------- | -------- | -------------------------------------------------------------- |
| `user`     | Yes      | Existing RouterOS username `{"type":"string"}`                 |
| `port`     | Yes      | Serial port name, e.g. 'serial0' or 'usb1' `{"type":"string"}` |
| `disabled` | No       | `{"default":false,"type":"boolean"}`                           |

## remove_special_login

**Remove Special Login Binding** · Risk: **destructive**

Removes a special-login entry by username (`/special-login remove [find user=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `user`    | Yes      | `{"type":"string"}` |

## list_ip_packing

**List IP Packet Packing Rules** · Risk: **read**

Lists MikroTik IP packet aggregation/packing settings (`/ip packing print detail`) used on wireless links.

No tool-specific parameters.
