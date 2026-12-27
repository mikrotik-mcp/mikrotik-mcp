---
title: "Hotspot Builder"
description: "Stand up a guest hotspot with a captive portal (gateway, DHCP, /ip hotspot, per-guest cap, walled garden) and generate printable vouchers, with preview-before-apply."
---

## Tools

- [Build Guest Hotspot (Captive Portal)](#build_guest_hotspot)
- [Generate Hotspot Vouchers](#generate_hotspot_vouchers)
- [List Hotspot Voucher Batches](#list_voucher_batches)
- [Remove a Hotspot Voucher Batch](#remove_voucher_batch)
- [Rate-Limit the Hotspot Login](#protect_hotspot_login)
- [Remove the Hotspot Login Rate Limit](#unprotect_hotspot_login)
- [Edit a HotSpot user quota and profile](#update_hotspot_user)
- [Sign in one consenting guest with a known HotSpot voucher](#redeem_hotspot_voucher)
- [Add hotspot user](#add_hotspot_user)

## build_guest_hotspot

**Build Guest Hotspot (Captive Portal)** · Risk: **dangerous**

Stands up a guest hotspot with a captive sign-in portal in one call: the gateway IP, an address pool, a DHCP server, the `/ip hotspot` server + profile (with a per-guest `rate_limit` bandwidth cap and optional `dns_name`), and a walled garden (the `walled_garden` domains reachable BEFORE sign-in, e.g. your payment/login pages). DEFAULTS TO A DRY RUN (`apply=false`) showing every command; set `apply=true` to build it. Generate printable guest codes with generate_hotspot_vouchers. Returns the plan or a build report.

| Parameter       | Required | Definition                                                                                                                                                                        |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`     | Yes      | Interface/bridge the hotspot runs on, e.g. 'guest-bridge' `{"type":"string"}`                                                                                                     |
| `subnet`        | No       | Hotspot subnet `{"default":"10.5.50.0/24","type":"string"}`                                                                                                                       |
| `gateway`       | No       | Router address in the hotspot subnet `{"default":"10.5.50.1","type":"string"}`                                                                                                    |
| `pool_range`    | No       | DHCP/hotspot pool; defaults to .10–.254 `{"type":"string"}`                                                                                                                       |
| `dns_name`      | No       | Captive-portal hostname, e.g. 'guest.wifi' `{"type":"string"}`                                                                                                                    |
| `rate_limit`    | No       | Per-guest max-limit (rx/tx) `{"default":"5M/5M","type":"string"}`                                                                                                                 |
| `walled_garden` | No       | Domains reachable before sign-in, e.g. ['*.stripe.com'] `{"type":"array","items":{"type":"string"}}`                                                                              |
| `apply`         | No       | false = preview (default); true = build `{"default":false,"type":"boolean"}`                                                                                                      |
| `reason`        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## generate_hotspot_vouchers

**Generate Hotspot Vouchers** · Risk: **write**

Creates `count` random guest login codes as `/ip hotspot user` entries (the same code serves as both username and password), each with an optional uptime limit and hotspot user profile — the printable vouchers you hand to guests. DEFAULTS TO A DRY RUN (`apply=false`) that just shows the codes it would create; set `apply=true` to add them. Every voucher of one call belongs to a batch (the `batch` name, or one made from the date), so `list_voucher_batches` can count how many were used and `remove_voucher_batch` can clear the unused ones. With `print=true` the tool also writes a print-ready HTML sheet (cards with cut lines, three across) and a CSV file to a folder on the MCP host and returns the paths; `title`, `validity`, `price` and `note` are printed on each card, and `login_url` adds a QR code that signs the guest in when scanned. Returns the generated codes.

| Parameter      | Required | Definition                                                                                               |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------- |
| `count`        | No       | `{"default":10,"type":"integer","minimum":1,"maximum":200}`                                              |
| `batch`        | No       | Batch name, e.g. 'hotel-2026-11' `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$"}`        |
| `print`        | No       | Write a printable HTML sheet and a CSV file `{"default":false,"type":"boolean"}`                         |
| `title`        | No       | Printed on each card `{"default":"Guest Wi-Fi","type":"string","maxLength":60}`                          |
| `validity`     | No       | Printed text, e.g. '1 day' `{"type":"string","maxLength":40}`                                            |
| `price`        | No       | Printed text, e.g. '5 EUR' `{"type":"string","maxLength":20}`                                            |
| `note`         | No       | Small print, e.g. how to connect `{"type":"string","maxLength":120}`                                     |
| `login_url`    | No       | Hotspot login address, e.g. 'http://hotspot.lan/login', for a QR code `{"type":"string","format":"uri"}` |
| `uptime_limit` | No       | Per-voucher uptime, e.g. '1h', '1d' `{"type":"string"}`                                                  |
| `profile`      | No       | Hotspot user profile to assign `{"type":"string"}`                                                       |
| `code_prefix`  | No       | Prefix for the generated codes `{"default":"g","type":"string"}`                                         |
| `apply`        | No       | false = preview codes (default); true = create `{"default":false,"type":"boolean"}`                      |

## list_voucher_batches

**List Hotspot Voucher Batches** · Risk: **read**

Lists the batches of vouchers made by generate_hotspot_vouchers: for each batch the number of vouchers, how many were used (the guest signed in at least once) and how many are still unused. Use it to see how a batch sells, or before you clear old unused codes with remove_voucher_batch. Hotspot users that were added another way are not listed.

No tool-specific parameters.

## remove_voucher_batch

**Remove a Hotspot Voucher Batch** · Risk: **destructive**

Removes the vouchers of one batch made by generate_hotspot_vouchers. By default only the UNUSED vouchers go (codes nobody signed in with), so a guest who is using one keeps access; `include_used=true` removes every voucher of the batch. DEFAULTS TO A DRY RUN (`apply=false`) that counts what would be removed. Use it to retire codes that were printed and not sold. A removed code can never sign in again.

| Parameter      | Required | Definition                                                                      |
| -------------- | -------- | ------------------------------------------------------------------------------- |
| `batch`        | Yes      | The batch name `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$"}` |
| `include_used` | No       | Also remove vouchers that were used `{"default":false,"type":"boolean"}`        |
| `apply`        | No       | false = count only; true = remove `{"default":false,"type":"boolean"}`          |

## protect_hotspot_login

**Rate-Limit the Hotspot Login** · Risk: **write**

Limits how fast one client can open connections to the hotspot login service, so guessing voucher codes or passwords by trying many of them is slowed and then blocked. It adds firewall rules in the `pre-hs-input` chain, which RouterOS runs before its own hotspot rules: a client that opens more than `per_minute` new connections to the login ports (tcp 64872-64875) is put in the address list `hs-login-flood` and dropped for `block_minutes`. DEFAULTS TO A DRY RUN (`apply=false`) that shows the rules. It limits connections for each client address, not attempts for each user name, so it cannot tell a wrong code from a page reload: keep `per_minute` well above normal use. Undo it with `unprotect_hotspot_login`. The router needs a hotspot for the chain to be used.

| Parameter       | Required | Definition                                                                   |
| --------------- | -------- | ---------------------------------------------------------------------------- |
| `per_minute`    | No       | `{"default":30,"type":"integer","minimum":5,"maximum":600}`                  |
| `burst`         | No       | `{"default":15,"type":"integer","minimum":1,"maximum":200}`                  |
| `block_minutes` | No       | `{"default":10,"type":"integer","minimum":1,"maximum":1440}`                 |
| `apply`         | No       | false = show the rules; true = add them `{"default":false,"type":"boolean"}` |

## unprotect_hotspot_login

**Remove the Hotspot Login Rate Limit** · Risk: **destructive**

Removes the rules `protect_hotspot_login` added and empties its block list. Clients that were blocked can sign in again at once. Rules you added yourself are not touched. Returns how many rules were removed.

No tool-specific parameters.

## update_hotspot_user

**Edit a HotSpot user quota and profile** · Risk: **dangerous**

Set a user profile, server, byte quota or uptime limit. A quota of zero removes that byte limit. Does not change credentials. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mac_address`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                 |
| `address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `email`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `routes`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `id`                | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm`           | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `unset`             | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                       |
| `profile`           | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                 |
| `server`            | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                 |
| `limit_bytes_in`    | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `limit_bytes_out`   | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `limit_bytes_total` | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `limit_uptime`      | No       | `{"type":"string","pattern":"^[0-9]{1,6}[smhdw]$"}`                                                                                                                               |
| `disabled`          | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`           | No       | `{"type":"string","maxLength":512}`                                                                                                                                               |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## redeem_hotspot_voucher

**Sign in one consenting guest with a known HotSpot voucher** · Risk: **dangerous**

Redeem a single known, locally generated guest voucher on the guest's confirmed IPv4 and MAC address. Only supports the named batch from generate_hotspot_vouchers. Requires exactly one waiting host. Consumes the voucher's allowance. Never retry a rejected or uncertain login.

| Parameter          | Required | Definition                                                                                                                                                                        |
| ------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ip`               | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `mac`              | Yes      | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                 |
| `batch`            | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$"}`                                                                                                                  |
| `voucher_password` | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_-]{0,24}[a-f0-9]{6}$"}`                                                                                                                  |
| `confirm_guest`    | Yes      | Repeat the consenting guest's IPv4, a space and MAC. `{"type":"string"}`                                                                                                          |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## add_hotspot_user

**Add hotspot user** · Risk: **dangerous**

Create a named HotSpot user disabled by default with a password, optional profile, MAC binding and quotas (/ip hotspot user add). Confirm the target. Refresh before retrying an unverified write.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `profile`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `server`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `mac_address`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                 |
| `address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`      |
| `email`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `routes`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `limit_uptime`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `limit_bytes_total` | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `limit_bytes_in`    | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `limit_bytes_out`   | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                       |
| `comment`           | No       | `{"type":"string"}`                                                                                                                                                               |
| `password`          | Yes      | User password, never returned `{"type":"string","minLength":1,"maxLength":255}`                                                                                                   |
| `disabled`          | No       | `{"default":true,"type":"boolean"}`                                                                                                                                               |
| `confirm`           | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
