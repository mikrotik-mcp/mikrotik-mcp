---
title: "RouterOS Inventory"
description: "Read a bounded table or settings snapshot from a selected router."
---

![RouterOS Inventory showing synthetic Dot1X sessions](/screenshots/routeros-inventory.jpg)

In **Router configuration → RouterOS Inventory**, select a router and choose **Tables** or **Settings**. Search for a menu path or use a shortcut. Select **Read snapshot** to contact the router. Changing the router or menu clears the previous result.

## Inspect a table

Use **Dot1X active** for authenticated sessions or **Proxy cache** for cached objects. The cache contents and the proxy cache rules are separate menus. The session and cache contents tables describe runtime state. RouterOS does not support creating copies of their rows on the tested CHR.

The table shows up to 25 rows at a time. **Total rows** covers the whole table. The filter only searches the loaded page, including returned fields outside the visible columns. Open a row to inspect every returned field or use its menu to copy a value. Internal IDs can disappear when a session ends. Refresh before reusing one. A changing table may shift rows between pages.

## Check settings

Select **Settings** and choose a menu such as **IPsec**. Open a property to inspect its value. Both views show selected fields and omit credentials. They cannot substitute for a configuration backup.

Active 802.1X sessions and proxy cache objects appear when the router authenticates a client or caches a response. The inventory can show these rows. Copying an ID in the dashboard only puts the value on the clipboard. RouterOS advertised `add copy-from` for both tables but rejected every copy on ARM64 CHR 7.24.8, 7.25.3 and 7.26rc2. See the [runtime table tests](/docs/guides/routeros-tool-selection#how-to-interpret-copy-from-on-runtime-tables).

The server checks module availability and access when reading. A listed menu may require a package, specific hardware or different RouterOS privileges. A failed refresh leaves the previous snapshot visible with an error. Read-only mode supports both views.

## Act on a snapshot

For an editable menu such as **DNS forwarders**, choose **Add row** or open an existing row. The drawer offers the actions registered for that menu. Depending on the router and enabled modules, these include monitoring, editing, toggling state, moving, resetting a single row's counters and removing a row. A missing or invalid internal ID prevents row actions. A runtime table may support removal even when it cannot create rows. Removing a Dot1X session can interrupt connectivity.

For a supported settings menu, choose **Edit settings**. Select the properties and supply their values. The form keeps the menu and any selected row ID fixed, including after **Reset**. It never fills in the operator confirmations. Follow the [review process](/docs/dashboard/routeros-operations) before submitting.

Once a change is submitted, close the drawer and **Refresh** before acting again. This also applies if the response was lost. A failed refresh keeps the previous data visible and disables actions. Read-only servers omit change controls.

## Page through live counters

For **/routing/route**, **/routing/stats/memory**, proxy cache contents and the traffic generator latency distribution, the reader selects a bounded page by internal ID. This works on CHR 7.25.3 even when the menu rejects the usual row selector. Only reading the latency distribution is needed to inspect it. No traffic is generated.

## Interpret an unavailable snapshot

A table with zero rows is a successful read. **No supported settings returned** means the router provided none of the requested properties, which can happen on virtual hardware. If RouterOS interrupts a read, check the router logs and device support. On a free CHR installation, also check whether the license includes cloud backups. The dashboard keeps these cases separate from malformed JSON.
