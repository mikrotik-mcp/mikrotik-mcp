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

## Review a change

Choose **Requires review** to see actions that can change state or run an active diagnostic. Read-only servers omit them. Use the module filter to find interface changes, package maintenance, script jobs, routing, certificates, storage or other tasks.

1. Check the router, tool description and risk badge. For a table operation, obtain a fresh internal ID from the appropriate listing. Choose the menu before entering its properties. Switching the menu clears the property selection.
2. Fill in the required inputs. A switch left blank uses the tool default. Select **Yes** or **No** to supply a value. Requests with multiple actions reveal the fields for the chosen action. High-impact actions require a reason. Keep secrets out of reasons and comments.
3. Choose **Review operation**. This validates the parameter schema without contacting the router. Verify the router and the masked summary. RouterOS support, permissions and tool-specific checks can still reject the action at execution time.
4. Choose **Back to edit** to revise it, or **Confirm and run** to submit it once. Confirmation expires after two minutes and applies only to that router and those inputs. The server still enforces the configured approval policy.
5. Check the result and read the affected state again. If the connection drops, verify the outcome before submitting another change.

For example, to edit one DNS forwarder, choose **Edit** for the relevant RouterOS item, select `/ip/dns/forwarders`, enter its stable ID and choose the properties to update. The form only offers properties supported for that menu. Enter the tool's target confirmation exactly as directed and review the change. Use [RouterOS Inventory](/docs/dashboard/routeros-inventory) to refresh the table afterward.

## Investigate recent activity

**Recent activity** uses the dashboard feed for the selected router. It includes calls to the enabled inventory and operations tools from both MCP clients and the dashboard. It does not poll the device. Counts cover only the events currently loaded, so pausing the feed, retention and recording settings affect what appears.

**Reads** and **Other calls** count attempts, including active tests in the second group. **Errors** is a subset of those attempts. A review without execution creates no tool call. Choose **Errors only** for the three latest matching failures. Select a call to inspect its recorded details, then use **Show all** to return to the three latest calls.

For **Add row**, **Edit row** and **Edit settings** from Inventory, enter a value for every selected property. Creation and settings changes require the exact menu. Editing a row requires the menu, a space and its internal ID. An incomplete target cannot receive a review token. In the standalone form, omitting properties still lets you inspect supported fields without changing the router.

On CHR versions without `/file recursive-print`, **Preview public text files → tree** lists up to 100 paths, including nested files, with type and size. The result marks truncation when more entries exist or the text exceeds 4,096 characters. The fallback runs only for an unsupported command. A permission denial stops the request.

When inspecting NTP peer metadata, **limit** counts peers. A single peer retains its available address and timing fields even with a limit of one. An empty metadata result appears as `[]`. A malformed response still produces an error.
