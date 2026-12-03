---
title: "Proxy Clients"
description: "Manage current user connections across managed SOCKS5, Telegram and WhatsApp proxies."
---

## Tools

- [Disconnect Proxy Sessions for One Account](#disconnect_proxy_user)

## disconnect_proxy_user

**Disconnect Proxy Sessions for One Account** · Risk: **write**

End the current connections of one named user of a managed SOCKS5, WhatsApp or Telegram proxy. Keeps protocol eligibility and credentials. On WhatsApp the named user's portal leases also end and shared-IP tunnels may continue for other accounts. Requires a runtime supporting a confirmed, targeted disconnect.

| Parameter  | Required | Definition                                                 |
| ---------- | -------- | ---------------------------------------------------------- |
| `protocol` | Yes      | `{"type":"string","enum":["socks5","mtproxy","whatsapp"]}` |
| `username` | Yes      | `{"type":"string","minLength":1,"maxLength":255}`          |
