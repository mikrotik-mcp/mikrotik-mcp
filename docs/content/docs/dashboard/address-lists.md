---
title: "Address Lists"
description: "Look up firewall list membership and review transfers between routers."
---

![Address Lists dashboard with synthetic lab data](/screenshots/address-lists.jpg)

Select the router and address family. Enter an address under **IP lookup** to check membership. Search the entries by address or list, then review the comment and state before making a change.

For a transfer, confirm the source router and selected lists, then check every destination. The destination must differ from the source. The copy skips existing list and address pairs. Dynamic entries are skipped unless you choose to include them. Existing firewall rules may immediately react to membership changes. Refresh the destination and check a representative entry. A read-only session can inspect lists without making changes.
