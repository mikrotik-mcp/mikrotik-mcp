---
title: "802.1X — Client"
description: "802.1X supplicant: authenticate the device to an upstream port (`/interface dot1x client`)."
---

## Tools

- [Add 802.1X Supplicant Client](#add_dot1x_client)
- [List 802.1X Supplicant Clients](#list_dot1x_clients)
- [Get 802.1X Supplicant Client Detail](#get_dot1x_client)
- [Update 802.1X Supplicant Client](#update_dot1x_client)
- [Remove 802.1X Supplicant Client](#remove_dot1x_client)

## add_dot1x_client

**Add 802.1X Supplicant Client** · Risk: **write**

Adds an 802.1X supplicant client entry on a specific interface (`/interface dot1x client add`) so the router authenticates itself to an upstream 802.1X authenticator (e.g. a managed switch or wireless AP). Use this when the MikroTik device is the _supplicant_ (client) side of 802.1X — not the server/authenticator side. `eap_methods` is a comma-separated list, e.g. `'eap-tls'`, `'eap-peap'`, `'eap-mschapv2'`, `'eap-ttls'`; `certificate` is required for eap-tls; `identity` is required for every method, and `password` for password-based EAP methods. Supply replacement credentials when copying. check_certificate requires RouterOS 7.26 or later. Copies return a verified ID. Standard creation returns the entry's full detail (including its `.id`) used by update_dot1x_client, get_dot1x_client, and remove_dot1x_client.

| Parameter            | Required | Definition                                                                                                                                                                                      |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`          | No       | Copy a stable row to an unused interface with disabled=true. Review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                       |
| `interface`          | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                               |
| `eap_methods`        | Yes      | Comma-separated EAP methods in order: eap-tls, eap-ttls, eap-peap, eap-mschapv2. `{"type":"string","pattern":"^eap-(?:tls\|ttls\|peap\|mschapv2)(?:,\\s*eap-(?:tls\|ttls\|peap\|mschapv2))*$"}` |
| `identity`           | Yes      | Required EAP identity (username) `{"type":"string","minLength":1}`                                                                                                                              |
| `anonymous_identity` | No       | `{"type":"string"}`                                                                                                                                                                             |
| `certificate`        | No       | Client certificate name for EAP-TLS or none to clear. `{"type":"string"}`                                                                                                                       |
| `check_certificate`  | No       | `{"type":"string","enum":["no","yes","yes-without-crl"]}`                                                                                                                                       |
| `password`           | No       | EAP password for password methods. Never read back. `{"type":"string"}`                                                                                                                         |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                             |
| `disabled`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                            |

## list_dot1x_clients

**List 802.1X Supplicant Clients** · Risk: **read**

Lists all 802.1X supplicant client entries configured on the device (`/interface dot1x client print`). Optionally filters by interface name (`interface_filter`), authentication status string (`status_filter`, e.g. `'authenticated'`, `'authenticating'`), or disabled state (`disabled_only`). Returns a table of all matching supplicant entries with their interface, EAP method, and status; for full detail on a single entry use get_dot1x_client.

| Parameter          | Required | Definition                                                               |
| ------------------ | -------- | ------------------------------------------------------------------------ |
| `interface_filter` | No       | `{"type":"string"}`                                                      |
| `status_filter`    | No       | Match status, e.g. 'authenticated', 'authenticating' `{"type":"string"}` |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}`                                     |

## get_dot1x_client

**Get 802.1X Supplicant Client Detail** · Risk: **read**

Fetches full detail for a single 802.1X supplicant client entry (`/interface dot1x client print detail`). Accepts either an interface name (e.g. `'ether3'`) or a RouterOS `.id` string (e.g. `'*1'`) from list_dot1x_clients as `client_id`. Returns the complete supplicant configuration including EAP method, identity, certificate, and current authentication status. For a bulk view of all entries use list_dot1x_clients.

| Parameter   | Required | Definition                                                                    |
| ----------- | -------- | ----------------------------------------------------------------------------- |
| `client_id` | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}` |

## update_dot1x_client

**Update 802.1X Supplicant Client** · Risk: **write-idempotent**

Modifies an existing 802.1X supplicant client entry (`/interface dot1x client set`) identified by interface name or RouterOS `.id` from list_dot1x_clients. `client_id` accepts an interface name (e.g. `'ether3'`) or a `.id` string starting with `'*'`. Only supplied fields are changed; pass `comment=""` to clear the comment. Returns the updated entry's full detail after the change. To add a new supplicant entry use add_dot1x_client; to delete one use remove_dot1x_client.

| Parameter            | Required | Definition                                                                                                                                                                                                |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interface`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                         |
| `eap_methods`        | No       | Comma-separated EAP methods in order: eap-tls, eap-ttls, eap-peap, eap-mschapv2. `{"type":"string","pattern":"^eap-(?:tls\|ttls\|peap\|mschapv2)(?:,\\s*eap-(?:tls\|ttls\|peap\|mschapv2))*$"}`           |
| `identity`           | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `anonymous_identity` | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `certificate`        | No       | Client certificate name for EAP-TLS or none to clear. `{"type":"string"}`                                                                                                                                 |
| `check_certificate`  | No       | `{"type":"string","enum":["no","yes","yes-without-crl"]}`                                                                                                                                                 |
| `password`           | No       | EAP password for password methods. Never read back. `{"type":"string"}`                                                                                                                                   |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                                                       |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                                                                      |
| `client_id`          | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}`                                                                                                                             |
| `unset`              | No       | Clear comment, anonymous_identity, certificate or password. `{"type":"array","items":{"type":"string","enum":["comment","anonymous_identity","anon_identity","anon-identity","certificate","password"]}}` |

## remove_dot1x_client

**Remove 802.1X Supplicant Client** · Risk: **destructive**

Removes an 802.1X supplicant client entry (`/interface dot1x client remove`) identified by interface name or RouterOS `.id` from list_dot1x_clients. `client_id` accepts an interface name (e.g. `'ether3'`) or a `.id` string starting with `'*'`. Resolves one stable ID before deletion and verifies its absence afterwards. Permanently stops 802.1X authentication on that interface; to temporarily halt authentication without deleting the entry use update_dot1x_client with `disabled=true`.

| Parameter   | Required | Definition                                                                    |
| ----------- | -------- | ----------------------------------------------------------------------------- |
| `client_id` | Yes      | Exact interface name or stable RouterOS .id `{"type":"string","minLength":1}` |
