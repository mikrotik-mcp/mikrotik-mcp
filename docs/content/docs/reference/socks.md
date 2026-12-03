---
title: "SOCKS Proxy"
description: "Inspect the native RouterOS SOCKS proxy listener and authentication settings (`/ip socks`)."
---

## Tools

- [List RADIUS Account SOCKS5 Access](#list_socks5_user_access)
- [Set Per-User SOCKS5 Access](#set_socks5_user_access)
- [Get Managed SOCKS5 RADIUS Endpoint](#get_socks5_radius_endpoint)
- [Get SOCKS Proxy Settings](#get_socks_settings)

## list_socks5_user_access

**List RADIUS Account SOCKS5 Access** · Risk: **read**

List exact User Manager usernames with their global disabled flag and independent SOCKS5 policy. Verify the configured read-only container policy mount and sentinel via SFTP.

No tool-specific parameters.

## set_socks5_user_access

**Set Per-User SOCKS5 Access** · Risk: **write-idempotent**

Enable or disable the SOCKS5 login of one exact existing User Manager username. Update only its dedicated SFTP deny marker and verify the resulting state. Global RADIUS status, credentials and other services are preserved. Applies to subsequent login attempts.

| Parameter  | Required | Definition                                        |
| ---------- | -------- | ------------------------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1,"maxLength":255}` |
| `enabled`  | Yes      | `{"type":"boolean"}`                              |

## get_socks5_radius_endpoint

**Get Managed SOCKS5 RADIUS Endpoint** · Risk: **read**

Read the IPv4 RADIUS authentication endpoint of one exact SOCKS5 container using the RADIUS_SERVER key in its named environment list. Returns only a validated endpoint and never the shared authentication secret.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}` |

## get_socks_settings

**Get SOCKS Proxy Settings** · Risk: **read**

Read the native RouterOS SOCKS4/SOCKS5 proxy settings (/ip socks print), including enabled, port, protocol version, VRF and authentication method.

No tool-specific parameters.
