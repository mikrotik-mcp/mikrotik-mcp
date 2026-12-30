---
title: "Enterprise Packages (Dude, TR-069, CALEA)"
description: "The Dude server, TR-069 CWMP client, and IP/Bridge CALEA rules (`/dude`, `/tr069-client`, `/ip firewall calea`, `/interface bridge calea`)."
---

## Tools

- [Get The Dude Server Status](#get_dude_status)
- [Update The Dude Server Settings](#update_dude_settings)
- [Get TR-069 (CWMP) Client Settings](#get_tr069_client)
- [Update TR-069 (CWMP) Client Settings](#update_tr069_client)
- [List IP & Bridge CALEA Rules](#list_calea_rules)

## get_dude_status

**Get The Dude Server Status** · Risk: **read**

Reads The Dude network-monitoring server configuration and status (`/dude print`). Use section=settings for /dude settings print, which can return no fields. Requires the dude package.

| Parameter | Required | Definition                                       |
| --------- | -------- | ------------------------------------------------ |
| `section` | No       | `{"type":"string","enum":["server","settings"]}` |

## update_dude_settings

**Update The Dude Server Settings** · Risk: **write-idempotent**

Enables/disables The Dude server or sets its data-directory (`/dude set`).

| Parameter        | Required | Definition                                                     |
| ---------------- | -------- | -------------------------------------------------------------- |
| `enabled`        | No       | `{"type":"boolean"}`                                           |
| `data_directory` | No       | Storage path for Dude DB, e.g. 'usb1/dude' `{"type":"string"}` |

## get_tr069_client

**Get TR-069 (CWMP) Client Settings** · Risk: **read**

Reads TR-069 ACS client configuration (`/tr069-client print`). Requires the `tr069-client` package.

No tool-specific parameters.

## update_tr069_client

**Update TR-069 (CWMP) Client Settings** · Risk: **write-idempotent**

Configures `/tr069-client set` — ACS URL, credentials, periodic inform interval, and enabled state.

| Parameter                     | Required | Definition                                                                          |
| ----------------------------- | -------- | ----------------------------------------------------------------------------------- |
| `client_certificate`          | No       | `{"type":"string","minLength":1}`                                                   |
| `connection_request_username` | No       | `{"type":"string","minLength":1}`                                                   |
| `provisioning_code`           | No       | `{"type":"string","minLength":1}`                                                   |
| `check_certificate`           | No       | `{"type":"boolean"}`                                                                |
| `connection_request_password` | No       | `{"type":"string","minLength":1}`                                                   |
| `enabled`                     | No       | `{"type":"boolean"}`                                                                |
| `vrf`                         | No       | `{"type":"string","minLength":1}`                                                   |
| `acs_url`                     | No       | ACS server URL `{"type":"string"}`                                                  |
| `username`                    | No       | `{"type":"string"}`                                                                 |
| `password`                    | No       | `{"type":"string"}`                                                                 |
| `periodic_inform_enabled`     | No       | `{"type":"boolean"}`                                                                |
| `periodic_inform_interval`    | No       | Use 1s or a RouterOS duration in whole seconds (1..4294967295). `{"type":"string"}` |
| `connection_request_port`     | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                    |

## list_calea_rules

**List IP & Bridge CALEA Rules** · Risk: **read**

Inspect state and counters for up to 128 rules per table on `/ip firewall calea` and `/interface bridge calea`. Requires the `calea` package. Omits match conditions and destinations. Use read_routeros_table with explicit fields for larger tables.

No tool-specific parameters.
