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
- [Edit a HotSpot user](#update_hotspot_user)
- [Sign in one consenting guest with a known HotSpot voucher](#redeem_hotspot_voucher)
- [Add hotspot user](#add_hotspot_user)

## build_guest_hotspot

**Build Guest Hotspot (Captive Portal)** · Risk: **dangerous**

Non-interactive /ip hotspot setup. Creates the gateway, pool, DHCP, captive portal, guest user profile and optional first user, WAN masquerade and walled garden. Reuses an exact gateway address. Review the dry run and check for conflicting services before applying. This can interrupt access. Changes are sequential and may be partial. Keep passwords out of the audit reason.

| Parameter           | Required | Definition                                                                                                                                                                                                                                                                                                           |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`         | Yes      | Guest interface or bridge `{"type":"string","minLength":1,"maxLength":64}`                                                                                                                                                                                                                                           |
| `subnet`            | No       | Canonical IPv4 guest network `{"default":"10.5.50.0/24","type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"}`                                                         |
| `gateway`           | No       | Router address in the guest network. Defaults to its first usable address. `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                              |
| `pool_range`        | No       | Disjoint address ranges inside the guest subnet. Exclude the gateway. Defaults to .10 through .254 on a /24 with gateway .1. `{"type":"string","minLength":1,"maxLength":1024}`                                                                                                                                      |
| `existing_pool`     | No       | Reuse a pool after verifying its name and exact pool_range. `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                        |
| `existing_dhcp`     | No       | Reuse an enabled DHCP server on this interface and existing_pool. Keeps current DHCP and network options. `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                          |
| `masq`              | No       | Add a source NAT masquerade rule for guest traffic leaving wan_interface. `{"default":false,"type":"boolean"}`                                                                                                                                                                                                       |
| `wan_interface`     | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                    |
| `dns_name`          | No       | Captive portal hostname valid for the selected certificate `{"type":"string","maxLength":253}`                                                                                                                                                                                                                       |
| `ssl_cert`          | No       | Installed certificate name for HTTPS, or import-other-certificate with certificate_file. Omit or use none to keep default login methods. `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                           |
| `certificate_file`  | No       | Staged PKCS#12 file with a private key for import-other-certificate. RouterOS consumes the file. The imported certificate remains even if subsequent setup fails. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                        |
| `passphrase`        | No       | Passphrase for certificate_file. Never include it in the audit reason. `{"type":"string"}`                                                                                                                                                                                                                           |
| `smtp_server`       | No       | Authorized SMTP relay for this network. 0.0.0.0 disables redirection. `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                   |
| `use_dnscache`      | No       | Advertise the gateway as DNS. Explicit true requires an existing DNS resolver on the router. False advertises upstream DNS. `{"type":"boolean"}`                                                                                                                                                                     |
| `dns_server`        | No       | Replaces router-wide upstream DNS servers on apply. Omit to keep existing settings. `{"minItems":1,"maxItems":16,"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}` |
| `username`          | No       | Optional first local guest. Requires password. `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                     |
| `password`          | No       | `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                                                                                                                                                    |
| `rate_limit`        | No       | Per-user limit on the new guest user profile. Select this profile when generating vouchers. `{"default":"5M/5M","type":"string","minLength":1}`                                                                                                                                                                      |
| `server_rate_limit` | No       | Aggregate limit for everyone on this server profile. `{"type":"string","minLength":1}`                                                                                                                                                                                                                               |
| `walled_garden`     | No       | Domains reachable before login `{"type":"array","items":{"type":"string","minLength":1}}`                                                                                                                                                                                                                            |
| `apply`             | No       | Review the dry run first. True applies the plan. `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                    |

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

**Edit a HotSpot user** · Risk: **dangerous**

Edit a HotSpot account by stable ID. Repeat the current name to rename the account or replace its password or TOTP key. Do not rotate credentials on printed vouchers. A quota of zero removes that byte limit. Only supplied properties change. Clear the comment with unset.

| Parameter              | Required | Definition                                                                                                                                                                                                                            |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mac_address`          | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                     |
| `address`              | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                          |
| `email`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `routes`               | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `id`                   | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                                     |
| `confirm`              | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                  |
| `name`                 | No       | New account name `{"type":"string","minLength":1,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                                                          |
| `password`             | No       | User password, never returned `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                                       |
| `otp_secret`           | No       | Base32 key for time-based one-time passwords. Missing padding is added. Never returned. `{"type":"string","minLength":1,"maxLength":4096,"pattern":"^[A-Z2-7]+={0,6}$"}`                                                              |
| `confirm_current_name` | No       | Repeat the current HotSpot name when changing the name, password or TOTP key. `{"type":"string","minLength":1,"pattern":"^[^\\p{Cc}]+$"}`                                                                                             |
| `unset`                | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                                                                           |
| `profile`              | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                     |
| `server`               | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                     |
| `limit_bytes_in`       | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `limit_bytes_out`      | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `limit_bytes_total`    | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `limit_uptime`         | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                   |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                  |
| `comment`              | No       | `{"type":"string","maxLength":512}`                                                                                                                                                                                                   |
| `reason`               | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                     |

## redeem_hotspot_voucher

**Sign in one consenting guest with a known HotSpot voucher** · Risk: **dangerous**

Redeem one known voucher for a consenting guest at the confirmed IPv4 and MAC. Use generate_hotspot_vouchers without a domain. For a domain, use a MAC-bound voucher in User Manager on this router with comment 'voucher-batch: <batch>' and a single local HotSpot RADIUS server. Requires exactly one waiting host. Consumes the voucher's allowance. Never retry a rejected or uncertain login.

| Parameter          | Required | Definition                                                                                                                                                                                                                                                                                      |
| ------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ip`               | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                                                    |
| `mac`              | Yes      | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                                                               |
| `batch`            | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$"}`                                                                                                                                                                                                                                |
| `domain`           | No       | Exact local User Manager RADIUS domain. Requires voucher_user and a split-domain HotSpot profile. `{"type":"string","maxLength":253,"format":"hostname","pattern":"^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"}` |
| `voucher_user`     | No       | User Manager voucher name without the domain. Omit for a local HotSpot voucher. `{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,31}$"}`                                                                                                                                                   |
| `voucher_password` | Yes      | Issued voucher code or the User Manager voucher's 16–32 character alphanumeric password. `{"anyOf":[{"type":"string","pattern":"^[A-Za-z0-9_-]{0,24}[a-f0-9]{6}$"},{"type":"string","pattern":"^[A-Za-z0-9]{16,32}$"}]}`                                                                        |
| `confirm_guest`    | Yes      | Repeat the consenting guest's IPv4 and MAC separated by a space. For User Manager append a space and the exact domain. `{"type":"string"}`                                                                                                                                                      |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                               |

## add_hotspot_user

**Add hotspot user** · Risk: **dangerous**

Create a named HotSpot user disabled by default with a password, optional TOTP key, profile, MAC binding and quotas (/ip hotspot user add). Confirm the target. Refresh before retrying an unverified write.

| Parameter           | Required | Definition                                                                                                                                                                                                                            |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`         | No       | Stable user .id. Supply a new password and replace any OTP secret. Copies stay disabled. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                            |
| `name`              | Yes      | `{"type":"string","minLength":1,"pattern":"^[^\\p{Cc}]+$"}`                                                                                                                                                                           |
| `profile`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `server`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `mac_address`       | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                     |
| `address`           | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                          |
| `email`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `routes`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                     |
| `limit_uptime`      | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                   |
| `limit_bytes_total` | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `limit_bytes_in`    | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `limit_bytes_out`   | No       | Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807. `{"anyOf":[{"type":"integer","minimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^(?:0\|[1-9]\\d{0,18})$"}]}` |
| `comment`           | No       | `{"type":"string"}`                                                                                                                                                                                                                   |
| `password`          | Yes      | User password, never returned `{"type":"string","minLength":1,"maxLength":255}`                                                                                                                                                       |
| `otp_secret`        | No       | Base32 key for time-based one-time passwords. Missing padding is added. Never returned. `{"type":"string","minLength":1,"maxLength":4096,"pattern":"^[A-Z2-7]+={0,6}$"}`                                                              |
| `disabled`          | No       | `{"default":true,"type":"boolean"}`                                                                                                                                                                                                   |
| `confirm`           | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                   |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                     |
