---
title: "E-mail (SMTP)"
description: "Router SMTP client settings and outbound e-mail delivery (`/tool e-mail`)."
---

## Tools

- [Get E-mail (SMTP) Settings](#get_email_settings)
- [Update E-mail (SMTP) Settings](#update_email_settings)
- [Send E-mail from Router](#send_router_email)

## get_email_settings

**Get E-mail (SMTP) Settings** · Risk: **read**

Reads global SMTP settings configured under `/tool e-mail print` (server, port, TLS mode, from address, username, VRF).

No tool-specific parameters.

## update_email_settings

**Update E-mail (SMTP) Settings** · Risk: **write-idempotent**

Configures global SMTP settings (`/tool e-mail set`) for router alerts, backups, and script notifications.

| Parameter                  | Required | Definition                                                                     |
| -------------------------- | -------- | ------------------------------------------------------------------------------ |
| `certificate_verification` | No       | `{"type":"string","enum":["no","yes","yes-without-crl"]}`                      |
| `tls_version`              | No       | `{"type":"string","enum":["any","only-1.2","only-1.3","min-1.2","min-1.3"]}`   |
| `tls`                      | No       | `{"type":"string","enum":["no","yes","starttls"]}`                             |
| `user`                     | No       | SMTP username `{"type":"string"}`                                              |
| `password`                 | No       | SMTP password `{"type":"string"}`                                              |
| `server`                   | No       | SMTP server hostname or IP `{"type":"string"}`                                 |
| `port`                     | No       | SMTP port (e.g. 587, 465, 25) `{"type":"integer","minimum":1,"maximum":65535}` |
| `from`                     | No       | Default sender address `{"type":"string"}`                                     |
| `vrf`                      | No       | Routing VRF name `{"type":"string"}`                                           |

## send_router_email

**Send E-mail from Router** · Risk: **write**

Sends an e-mail directly from the MikroTik router (`/tool e-mail send`) using configured or overridden SMTP settings. Attach only reviewed files. Per-message credentials require both user and password with explicit TLS and certificate verification (defaults to yes for credentials).

| Parameter                  | Required | Definition                                                                                                                      |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `to`                       | Yes      | Recipient e-mail address or comma-separated addresses `{"type":"string"}`                                                       |
| `as_value`                 | No       | Return [] after the native empty receipt and router-wide SMTP success. This cannot confirm inbox delivery. `{"type":"boolean"}` |
| `subject`                  | Yes      | E-mail subject `{"type":"string"}`                                                                                              |
| `body`                     | No       | Message body `{"type":"string"}`                                                                                                |
| `cc`                       | No       | `{"type":"string"}`                                                                                                             |
| `file`                     | No       | Comma-separated router filenames to attach `{"type":"string"}`                                                                  |
| `from`                     | No       | `{"type":"string"}`                                                                                                             |
| `server`                   | No       | `{"type":"string"}`                                                                                                             |
| `port`                     | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                |
| `certificate_verification` | No       | `{"type":"string","enum":["no","yes","yes-without-crl"]}`                                                                       |
| `tls_version`              | No       | `{"type":"string","enum":["any","only-1.2","only-1.3","min-1.2","min-1.3"]}`                                                    |
| `tls`                      | No       | `{"type":"string","enum":["no","yes","starttls"]}`                                                                              |
| `user`                     | No       | SMTP username `{"type":"string"}`                                                                                               |
| `password`                 | No       | SMTP password `{"type":"string"}`                                                                                               |
