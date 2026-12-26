---
title: "Certificate Steward"
description: "Certificate lifecycle helpers: a one-call expiry audit and Let's Encrypt issuance/renewal via RouterOS's ACME client — so a TLS cert never silently lapses."
---

## Tools

- [Audit Certificate Expiry](#audit_certificate_expiry)
- [Request/Renew Let's Encrypt Certificate](#request_letsencrypt_certificate)

## audit_certificate_expiry

**Audit Certificate Expiry** · Risk: **read**

Scans every certificate in the device store (`/certificate print detail`) and reports how long until each one expires — sorted by urgency, with anything ALREADY EXPIRED or expiring within `warn_within_days` (default 30) flagged first. Use this to catch a TLS cert (SSTP, API-SSL, hotspot, REST/www-ssl) before it lapses and silently breaks a service. For the full detail of one certificate use get_certificate; to obtain/renew a Let's Encrypt cert use request_letsencrypt_certificate. Returns a grouped report (expired · expiring soon · ok), plus any certs with no parseable expiry (e.g. unsigned templates).

| Parameter          | Required | Definition                                                                                                                                   |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `warn_within_days` | No       | Flag certificates expiring within this many days as 'expiring soon' `{"default":30,"type":"integer","minimum":1,"maximum":9007199254740991}` |

## request_letsencrypt_certificate

**Request/Renew Let's Encrypt Certificate** · Risk: **write**

Submit an ACME request for one DNS name. Defaults to Let's Encrypt. RouterOS requires inbound HTTP-01 validation on port 80. Modern releases manage renewal in /certificate. Check the issued certificate and service binding separately. Set directory_url only for a trusted alternate CA on RouterOS with add-acme support.

| Parameter       | Required | Definition                                                                                                                              |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `dns_name`      | Yes      | DNS name that resolves to this router, e.g. vpn.example.com `{"type":"string"}`                                                         |
| `directory_url` | No       | Trusted HTTPS ACME directory URL without credentials, query or fragment. Uses /certificate add-acme. `{"type":"string","format":"uri"}` |
