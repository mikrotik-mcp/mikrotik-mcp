---
title: "Device Capabilities"
description: "What a device can actually do: RouterOS version and channel, board and architecture, wireless stack, enabled packages, and device-mode permissions — the facts that decide which tools are usable on it."
---

## Tools

- [Get Device Capabilities](#get_device_capabilities)
- [Refresh Device Capabilities](#refresh_device_capabilities)
- [Inspect RouterOS menus and command syntax](#inspect_routeros_command)

## get_device_capabilities

**Get Device Capabilities** · Risk: **read**

Reports what this RouterOS device can actually do — version and release channel, board and architecture, whether it is a RouterBOARD, which wireless stack it answers on (`/interface wifi` vs legacy `/interface wireless` vs `/caps-man`), enabled optional packages, and RouterOS 7.13+ device-mode permissions. Also states what those facts unlock or block. Use this when a tool reported that it is 'not available on this device' and you need to know exactly what is missing, or before suggesting a feature that needs a package. Probed once per device and cached for 6 hours; call refresh_device_capabilities to force a reprobe. Read-only.

No tool-specific parameters.

## refresh_device_capabilities

**Refresh Device Capabilities** · Risk: **read**

Discards the cached capability probe for this device and probes again immediately, bypassing the 6-hour TTL. Use after installing or enabling a RouterOS package, upgrading firmware, or changing device-mode — anything that changes what the router supports. Returns the freshly probed capabilities. Read-only: it runs `/system` print commands and changes nothing on the device.

No tool-specific parameters.

## inspect_routeros_command

**Inspect RouterOS menus and command syntax** · Risk: **read**

Use RouterOS v7 /console inspect to list child menus and arguments or analyze a command fragment without executing it. Empty path selects the root. Set request to a comma-separated combination of self, child, completion, highlight and syntax. Both self and child include the addressed node and its children. For syntax help use path or input. Completion and highlight analyze input. Use menu, command and argument names only, never secrets.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`        | No       | `{"default":"child","type":"string","pattern":"^(?:self\|child\|completion\|highlight\|syntax)(?:,(?:self\|child\|completion\|highlight\|syntax)){0,4}$"}`                                                                                                                                                                                                     |
| `input`          | No       | Absolute or relative command fragment, e.g. /ip/address/pr or add disabled=. Preserve a trailing space for the next argument. Omit argument values and scripts. `{"type":"string","minLength":1,"maxLength":512,"pattern":"^[A-Za-z0-9_./ !-]+=?$"}`                                                                                                           |
| `path`           | No       | Case-sensitive path, e.g. /ip/dns, ip dns or ip,dns. Dotted argument names such as local.role are allowed. `{"default":"","type":"string","maxLength":180,"pattern":"^\\/?(?:[a-zA-Z0-9.-]+(?:[ ,/][a-zA-Z0-9.-]+)*)?$"}`                                                                                                                                      |
| `as_value`       | No       | Return structuredContent.rows. Defaults to false for child alone and true otherwise. Text tables can truncate wide output. `{"type":"boolean"}`                                                                                                                                                                                                                |
| `without_paging` | No       | Disable console paging. Defaults to true for text tables. `{"type":"boolean"}`                                                                                                                                                                                                                                                                                 |
| `proplist`       | No       | Distinct output fields. Use describe_routeros_fields with menu=/console and operation=inspect. Select type to distinguish mixed rows. `{"minItems":1,"maxItems":14,"type":"array","items":{"type":"string","enum":["type","name","node-type","completion","style","offset","preference","show","highlight","symbol","symbol-type","nested","nonorm","text"]}}` |
