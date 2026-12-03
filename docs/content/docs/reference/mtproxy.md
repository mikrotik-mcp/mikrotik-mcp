---
title: "Telegram MTProxy"
description: "Manage expiring Telegram MTProxy credentials linked to a router's User Manager accounts."
---

## Tools

- [List User Manager MTProxy Credentials](#list_mtproxy_users)
- [Issue a Telegram MTProxy Credential](#issue_mtproxy_user)
- [Rotate a Telegram MTProxy Credential](#rotate_mtproxy_user_secret)
- [Set MTProxy Credential Expiry](#update_mtproxy_user_expiry)
- [Revoke a Telegram MTProxy Credential](#revoke_mtproxy_user)

## list_mtproxy_users

**List User Manager MTProxy Credentials** · Risk: **read**

List managed Telegram MTProxy credentials and their expiration on this device's configured Telemt endpoint. The dashboard checks linked User Manager accounts every 60 seconds and revokes keys for confirmed disabled or deleted accounts. Telegram connects with a bearer secret.

No tool-specific parameters.

## issue_mtproxy_user

**Issue a Telegram MTProxy Credential** · Risk: **write**

Create a personal MTProxy link for an existing enabled User Manager account, with an explicit expiry within the configured lifetime limit. Credential-bearing links are returned in structuredContent.links.

| Parameter   | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `username`  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `expiresAt` | Yes      | Future RFC 3339 expiration within the configured maximum credential lifetime. `{"type":"string","format":"date-time","pattern":"^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$"}` |

## rotate_mtproxy_user_secret

**Rotate a Telegram MTProxy Credential** · Risk: **destructive**

Replace the secret of an existing enabled User Manager account's MTProxy credential. Previous links become invalid when Telemt applies the change. The new links are returned in structuredContent.links.

| Parameter  | Required | Definition                        |
| ---------- | -------- | --------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1}` |

## update_mtproxy_user_expiry

**Set MTProxy Credential Expiry** · Risk: **write-idempotent**

Renew or shorten an existing managed MTProxy credential, checking the enabled User Manager account. Set an expiration within the configured lifetime limit.

| Parameter   | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `username`  | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `expiresAt` | Yes      | Future RFC 3339 expiration within the configured maximum credential lifetime. `{"type":"string","format":"date-time","pattern":"^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$"}` |

## revoke_mtproxy_user

**Revoke a Telegram MTProxy Credential** · Risk: **destructive**

Delete the selected user's managed Telemt credential, including when its User Manager account has already been disabled or deleted.

| Parameter  | Required | Definition                        |
| ---------- | -------- | --------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1}` |
