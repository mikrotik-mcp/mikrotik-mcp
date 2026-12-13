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

The server checks module availability and access when reading. A listed menu may require a package, specific hardware or different RouterOS privileges. A failed refresh leaves the previous snapshot visible with an error. Read-only mode supports both views.
