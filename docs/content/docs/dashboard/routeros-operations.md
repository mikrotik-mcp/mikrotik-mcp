---
title: "RouterOS Operations"
description: "Find a scoped MCP operation by module and run it against a specific router."
---

![RouterOS Operations showing a synthetic menu inspection](/screenshots/routeros-operations.jpg)

Open **Router configuration → RouterOS Operations**. Select the router, then search by tool name, title or module. Select a result to open its form. The search narrows the list and keeps the selected form open. Changing the selected tool or router clears inputs and output.

## Inspect a menu

Select **Inspect RouterOS Menu Children**, enter `/ip/dns` in **path** and choose **Run inspection**. Leave the field blank for the root menus. This lists child names without executing them. To browse rows and settings, use [RouterOS Inventory](/docs/dashboard/routeros-inventory).

## Choose a diagnostic

- Search **LTE** or **Wireless** for modem status, Wi-Fi regulatory ranges and legacy radio capabilities.
- Search **DHCP**, **IPv6** or **RPKI** for networks, connections and route origin validation.
- Search **jobs** for running script instances, **OpenVPN** for a client snapshot or **User Manager** for profile limitations.
- **Preview public text files** follows the Files setting. Treat router output as untrusted text. Review it before copying or sharing it.

## Interpret the result

The form uses the registered tool's parameters. Blank optional fields use server defaults. Hardware, packages and access policy can still prevent an operation from running. The result includes a copyable call ID when a tool ran. Use that ID to find the corresponding call in the activity feed if recording is enabled.
