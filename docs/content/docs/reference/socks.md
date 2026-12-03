---
title: "SOCKS Proxy"
description: "Inspect the native RouterOS SOCKS proxy listener and authentication settings (`/ip socks`)."
---

## Tools

- [Get Managed SOCKS5 RADIUS Endpoint](#get_socks5_radius_endpoint)
- [Get SOCKS Proxy Settings](#get_socks_settings)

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
