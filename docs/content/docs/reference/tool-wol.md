---
title: "Wake-on-LAN"
description: "Send Wake-on-LAN magic packets (`/tool wol`)."
---

## Tools

- [Send Wake-on-LAN Magic Packet](#wake_on_lan)

## wake_on_lan

**Send Wake-on-LAN Magic Packet** · Risk: **write**

Request Wake-on-LAN for one device by MAC address. Specify its LAN bridge or port to broadcast an Ethernet magic packet. Omitting interface uses UDP to 255.255.255.255 port 9 via the default route, often the WAN. Command acceptance does not verify delivery or power-on.

| Parameter   | Required | Definition                                                                                                                                                                                                                                                                                                          |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mac`       | Yes      | Target adapter MAC, e.g. 02:00:00:00:00:05. `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$"}`                                                                                                                                                                                                  |
| `interface` | No       | Exact running interface name or stable .id. Omit only for UDP via the main default route. `{"anyOf":[{"type":"string","minLength":1,"maxLength":512,"pattern":"^(?!\\*\|\\d+(?:-\\d+)?$)\\S(?:[^\\r\\n]*\\S)?$"},{"type":"string","pattern":"^\\*[0-9a-fA-F]+$","description":"Stable .id from a fresh listing"}]}` |
| `as_value`  | No       | Use RouterOS as-value and return the empty result array as JSON. This still sends a wake request. `{"type":"boolean"}`                                                                                                                                                                                              |
