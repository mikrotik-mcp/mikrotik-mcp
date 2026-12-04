---
title: "WhatsApp Proxy"
description: "Inspect the configured WhatsApp relay, chat and media listeners, connections and traffic."
---

## Tools

- [Check WhatsApp Location Provider](#check_whatsapp_location_provider)
- [List WhatsApp Portal Access](#list_whatsapp_user_access)
- [Set WhatsApp Portal Access](#set_whatsapp_user_access)
- [Get WhatsApp Proxy Service](#get_whatsapp_proxy_service)
- [Get WhatsApp Proxy Usage](#get_whatsapp_proxy_usage)

## check_whatsapp_location_provider

**Check WhatsApp Location Provider** · Risk: **read**

Test IPU from this device's configured WhatsApp relay container. Runs one certificate-verified IPv4 HTTPS request for the fixed public test IP 8.8.8.8 with an eight-second timeout. Reports HTTP and curl status, verified test address and available city/country. The elapsedMs field gives time since request start at DNS lookup, TCP connect, TLS handshake and completion. A null stage means curl recorded no elapsed time for it. The total preserves zero. Uses no client IPs or credentials.

No tool-specific parameters.

## list_whatsapp_user_access

**List WhatsApp Portal Access** · Risk: **read**

List exact User Manager usernames, global disabled state and eligibility to sign in to this device’s managed WhatsApp HTTPS portal. Checks the dedicated read-only policy mount and sentinel.

No tool-specific parameters.

## set_whatsapp_user_access

**Set WhatsApp Portal Access** · Risk: **write-idempotent**

Grant or revoke one User Manager account's eligibility for a temporary source-IP lease through the WhatsApp portal. Changes only its WhatsApp allow marker and verifies the resulting policy.

| Parameter  | Required | Definition                                        |
| ---------- | -------- | ------------------------------------------------- |
| `username` | Yes      | `{"type":"string","minLength":1,"maxLength":255}` |
| `enabled`  | Yes      | `{"type":"boolean"}`                              |

## get_whatsapp_proxy_service

**Get WhatsApp Proxy Service** · Risk: **read**

Inspect the configured WhatsApp proxy container, advertised chat and media ports and available service controls. Returns only the client endpoint and selected RouterOS container fields.

No tool-specific parameters.

## get_whatsapp_proxy_usage

**Get WhatsApp Proxy Usage** · Risk: **read**

Read the current private WhatsApp accounting snapshot from the configured container. Return cumulative frontend bytes, TCP sessions, sampled concurrency and TCP backend health per chat or media channel.

No tool-specific parameters.
