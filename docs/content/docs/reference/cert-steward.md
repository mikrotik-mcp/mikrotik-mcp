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

Submit an ACME request for one DNS name. Defaults to Let's Encrypt. RouterOS requires inbound HTTP-01 validation on port 80. Modern releases manage renewal in /certificate. Check the issued certificate and service binding separately. Set directory_url only for a trusted alternate CA on RouterOS with add-acme support. Use as_value for the record ID on modern releases or progress on legacy versions. Sampling intervals and once are legacy only.

| Parameter               | Required | Definition                                                                                                                                                                                                                           |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `once`                  | No       | Take a single progress sample. Set duration instead for a bounded window. Sampling does not stop the operation. `{"type":"boolean"}`                                                                                                 |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                           |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                  |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                 |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                         |
| `as_value`              | No       | Return a JSON progress sample. Confirm the outcome separately before retrying. `{"type":"boolean"}`                                                                                                                                  |
| `progress_file`         | No       | Private .txt progress log on the router. A log alone does not establish issuance. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}`                   |
| `append`                | No       | Append to an existing progress_file. `{"type":"boolean"}`                                                                                                                                                                            |
| `confirm_file`          | No       | Repeat progress_file exactly. For append add a space and append. `{"type":"string"}`                                                                                                                                                 |
| `type`                  | No       | Legacy ACME challenge type on routers advertising type. Never migrates to add-acme. `{"type":"string","enum":["http-01","cloud-dns"]}`                                                                                               |
| `dns_name`              | Yes      | DNS name that resolves to this router, e.g. vpn.example.com `{"type":"string"}`                                                                                                                                                      |
| `eab_kid`               | No       | External account binding identifier. Requires the matching base64url key. `{"type":"string","minLength":1}`                                                                                                                          |
| `eab_hmac_key`          | No       | Base64url key from the selected ACME provider. Supply only with the matching EAB ID. `{"type":"string","minLength":1,"format":"base64url","contentEncoding":"base64url","pattern":"^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$"}` |
| `confirm_dns_name`      | No       | Repeat dns_name when requesting a new private key. `{"type":"string"}`                                                                                                                                                               |
| `reset_private_key`     | No       | Legacy enable-ssl-certificate only. True replaces the private key. No automatic migration when true. `{"type":"boolean"}`                                                                                                            |
| `directory_url`         | No       | Trusted HTTPS ACME directory URL without credentials, query or fragment. Uses add-acme unless a legacy key, type or log option is supplied. `{"type":"string","format":"uri"}`                                                       |
