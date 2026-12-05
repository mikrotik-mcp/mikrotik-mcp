---
title: "Dashboard navigation"
description: "Practical setup, operations and limits for Dashboard navigation."
---

The sidebar groups pages by the task you want to complete. Each page belongs to
one category; pinned shortcuts are independent and keep their saved order.

| Category             | Pages                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Monitoring           | Overview, Home Internet, Service Health, Flows, Live Feed, Alerts, Schedules                       |
| Network              | Devices, Interfaces, Topology, L2 Fabric, CAPsMAN, Service Routing                                 |
| Users & VPN          | Clients, OpenVPN, WireGuard Users, SOCKS5, Telegram MTProxy, WhatsApp Proxy, RADIUS & UM           |
| Diagnostics          | Investigations, Client Check, Round-trip Lab, Simulator, Packets, Flight Recorder, Support Bundles |
| Security             | Attacks, Vulnerabilities, Policies                                                                 |
| Router configuration | Terminal, Explain, Change Plan, Transactions, Drift Guard                                          |
| Backup & recovery    | Snapshots, Backups, S3 Backups, Router Migration, Recovery Lab                                     |
| MCP workspace        | Prompts, Memory, Modules, Access Scope, Config, Releases                                           |

## Finding a page

- The active page opens its category automatically. Category headings show item
  counts and can be expanded independently. Navigation scrolls its active link
  into view without moving the main page.
- **Find a page** searches page names, descriptions, categories and common terms.
  For example: `wifi` finds CAPsMAN, `user manager` finds RADIUS & UM,
  `mcp permissions` finds Access Scope, and `service probes` finds Config.
- Search is local to navigation; it does not query router data. All words must
  match, ignoring case. Clear the search to restore the normal category list.
- Use the pin beside any page to keep a shortcut above the categories.
- Existing hash links such as `#openvpn`, `#aaa` and `#capsman` are unchanged.

**Config** and **Access Scope** configure the MCP server and its permissions.
**Router configuration** contains tools for understanding, planning and auditing
changes on a router. **Simulator** belongs to Diagnostics because it traces a
hypothetical packet without applying router changes.

## Maintaining the menu

`ui/observability/navigation-sections.ts` owns the category order, membership and
search aliases. Page labels and route IDs remain in `navigation.ts`. The sidebar,
page breadcrumb and header category all use this same category metadata.

When adding a page, assign it to exactly one category and update the navigation
tests. Do not rename a route ID just to move its menu entry: bookmarks and saved
pins use those IDs.

## Manage central portal access

Open **Users & VPN → RADIUS & UM → Protocol access**, select the router, then choose **OpenVPN**, **WireGuard**, **SOCKS5**, **Telegram MTProxy** or **WhatsApp Proxy**. The **Proxy portal access** panel controls what a signed-in RADIUS user can open at `portal.alitorki.ir`.

1. In **Router-wide policy**, turn on the protocol and choose the default for RADIUS accounts. The projected allowed and blocked counts include individual overrides. **Apply to this router** also adopts future accounts into this policy. **Apply and block all** overrides individual grants.
2. Select an account in **RADIUS accounts**. Choose **Allow**, **Block** or **Use account default**, then **Save account access**. A globally disabled RADIUS account cannot sign in.
3. For OpenVPN or WireGuard, select the account and attach its existing client configuration under **Personal connection profile**. Choose **Assign profile**. **Replace profile** and **Remove profile** act on the selected account. A WireGuard configuration must match exactly one peer tagged for the same username. The portal returns each file only to its authorized owner.
4. For Telegram, issue a personal secret in the credential panel on the same tab. SOCKS5 users receive the configured endpoint and use their own RADIUS password. The WhatsApp action supplies the configured chat and media ports.
5. The panel shows pending gateway updates and the latest error. **Retry updates** attempts delivery immediately. A background reconciliation runs every minute while the dashboard is active. The gateway may continue to honor its previous state until it confirms the update.

Blocking OpenVPN closes active RADIUS OpenVPN sessions for that username. Enforcing the decision on future OpenVPN logins requires the OpenVPN-only NAS to use the portal RADIUS policy endpoint. WireGuard policy applies to the assigned peer. Telegram policy revokes the managed personal secret. SOCKS5 and WhatsApp use their configured native access directories.
