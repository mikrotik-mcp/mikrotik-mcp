---
title: "Certificates"
description: "X.509 certificate management (`/certificate`)."
---

## Tools

- [List Certificates](#list_certificates)
- [Get Certificate Trust Settings](#get_certificate_settings)
- [List Built-in CA Certificates](#list_builtin_certificates)
- [Get Certificate Details](#get_certificate)
- [Create Certificate Template](#create_certificate)
- [Sign Certificate](#sign_certificate)
- [Remove Certificate](#remove_certificate)
- [Import Certificate from File](#import_certificate)
- [Export a Public Certificate](#export_certificate)
- [Enroll or approve a certificate request](#request_certificate_operation)
- [Check an attached certificate card or issue a local SCEP challenge](#manage_local_certificate_access)

## list_certificates

**List Certificates** · Risk: **read**

Lists certificates from the device certificate store (`/certificate`). Use to browse all installed certificates — CA, TLS server, client, and self-signed — along with their validity, fingerprint, and key-usage flags. Returns all entries or those matching an optional partial `name_filter` on the certificate name. Includes stable .id values. For public details on a single certificate use `get_certificate`.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## get_certificate_settings

**Get Certificate Trust Settings** · Risk: **read**

Read global built-in trust store defaults and CRL settings (/certificate settings print).

No tool-specific parameters.

## list_builtin_certificates

**List Built-in CA Certificates** · Risk: **read**

Read public built-in trust anchors (/certificate builtin print), optionally filtered by common name. Use list_certificates for installed IDs.

| Parameter     | Required | Definition                                    |
| ------------- | -------- | --------------------------------------------- |
| `name_filter` | No       | Partial common name match `{"type":"string"}` |

## get_certificate

**Get Certificate Details** · Risk: **read**

Retrieves public metadata and the stable .id for a single named certificate. Use to inspect a certificate's subject, issuer, expiry date, fingerprint, key-usage flags, and trust status. Takes the certificate `name` as a string — use `list_certificates` to find available names. For bulk browsing of all certificates use `list_certificates`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_certificate

**Create Certificate Template** · Risk: **write**

Creates an unsigned certificate template in the device store (`/certificate add`). Use as the first step in generating a local PKI certificate — sets subject fields (common-name, country, organization), RSA key size, validity period in days, and key-usage flags (e.g. 'tls-server', 'key-cert-sign'). The resulting certificate is NOT yet signed; call `sign_certificate` next to self-sign it or sign it with a named CA certificate. To register an externally generated cert/key file already on the device filesystem use `import_certificate`. Returns the created certificate's full detail including its name.

| Parameter          | Required | Definition                                                                                        |
| ------------------ | -------- | ------------------------------------------------------------------------------------------------- |
| `name`             | Yes      | Name for the certificate `{"type":"string"}`                                                      |
| `common_name`      | Yes      | Common name (CN), e.g. a hostname or domain `{"type":"string"}`                                   |
| `key_size`         | No       | RSA key size in bits `{"default":2048,"type":"integer","minimum":1024,"maximum":8192}`            |
| `days_valid`       | No       | Validity period in days `{"default":365,"type":"integer","minimum":1,"maximum":9007199254740991}` |
| `key_usage`        | No       | Comma-separated key usages, e.g. 'tls-server' `{"type":"string"}`                                 |
| `country`          | No       | Country code (C), e.g. 'US' `{"type":"string"}`                                                   |
| `state`            | No       | State or province (ST) `{"type":"string"}`                                                        |
| `locality`         | No       | Locality / city (L) `{"type":"string"}`                                                           |
| `organization`     | No       | Organization (O) `{"type":"string"}`                                                              |
| `unit`             | No       | Organizational unit (OU) `{"type":"string"}`                                                      |
| `subject_alt_name` | No       | Subject Alternative Name(s), e.g. 'DNS:example.com,IP:1.2.3.4' `{"type":"string"}`                |
| `trusted`          | No       | Whether the certificate is trusted for chain verification `{"type":"boolean"}`                    |

## sign_certificate

**Sign Certificate** · Risk: **write**

Signs an existing certificate template (`/certificate sign`) to produce a valid certificate. Omit `ca` to produce a self-signed certificate; supply the name of an existing CA certificate in `ca` to issue it under that CA. RouterOS self-signs ONLY a template whose key-usage has key-cert-sign (a CA); for a server or client certificate without it (for example digital-signature,key-encipherment,tls-server), omitting `ca` fails with 'CA not found': make a CA first and pass it in `ca`. IMPORTANT: certificate stores are PER-DEVICE — the template (and the `ca`, if given) must live on the SAME router this runs on. A 'CA not found' error with `ca` given usually means the CA was created on a different device; verify with list_certificates on this device first (and check the targeting). Set the common name (CN) when you create the template (create_certificate), not here — `/certificate sign` has no CN option. May run for several seconds while the device generates key material. Returns the signing operation output from the device.

| Parameter | Required | Definition                                                                                                 |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `name`    | Yes      | Name of the certificate template to sign `{"type":"string"}`                                               |
| `ca`      | No       | Name of the CA certificate to sign with (must exist on THIS device; omit to self-sign) `{"type":"string"}` |

## remove_certificate

**Remove Certificate** · Risk: **destructive**

Permanently deletes a named certificate from the device store (`/certificate remove [find name=...]`). Performs an existence check first and returns an error if the certificate is not found. Removing a CA certificate will invalidate any leaf certificates it signed. Use `list_certificates` to browse certificate names before removal.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## import_certificate

**Import Certificate from File** · Risk: **write**

Imports a certificate or private key from a file already present on the device filesystem (`/certificate import`). Use when you have uploaded a PEM, DER, or PKCS12 file to the device via FTP/SCP/Winbox and need to register it in the certificate store. Supply `passphrase` if the key is encrypted, and `name` to label the imported entry in the store. To generate a certificate locally on the device instead use `create_certificate` followed by `sign_certificate`.

| Parameter    | Required | Definition                                                                                                                                         |
| ------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trusted`    | No       | Set trust during import and verify new certificate IDs. Omit for RouterOS defaults. Unsupported devices refuse before import. `{"type":"boolean"}` |
| `file_name`  | Yes      | Name of the certificate/key file to import `{"type":"string"}`                                                                                     |
| `passphrase` | No       | Passphrase protecting the imported key, if any `{"type":"string"}`                                                                                 |
| `name`       | No       | Name to assign to the imported certificate `{"type":"string"}`                                                                                     |

## export_certificate

**Export a Public Certificate** · Risk: **write**

Export a named public certificate as a .crt file on the router (/certificate export-certificate type=pem). Never exports a private key. Use a new filename stem, then download_file to retrieve it.

| Parameter   | Required | Definition                                                                                        |
| ----------- | -------- | ------------------------------------------------------------------------------------------------- |
| `name`      | Yes      | `{"type":"string","minLength":1}`                                                                 |
| `file_name` | Yes      | New filename without extension or directory `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,80}$"}` |

## request_certificate_operation

**Enroll or approve a certificate request** · Risk: **dangerous**

Request ACME via the default authority for one owned domain, use a trusted HTTPS SCEP endpoint, create an encrypted CSR, sign a reviewed CSR with SHA-256, or grant a fingerprint-verified SCEP request. Validate subject, SANs, key usage and authority independently before issuance. Results omit key and challenge data. Do not retry an uncertain request.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"acme"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"domain":{"type":"string","maxLength":253,"pattern":"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$"}},"required":["action","name","domain"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"scep"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"template":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"url":{"type":"string","maxLength":512,"format":"uri"},"challenge_password":{"type":"string","minLength":1,"maxLength":256}},"required":["action","name","template","url","challenge_password"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"create"},"template":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"key_passphrase":{"type":"string","minLength":12,"maxLength":256}},"required":["action","template","key_passphrase"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"sign"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:csr\|pem)$"},"ca":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"days":{"type":"integer","minimum":1,"maximum":397},"subject_verified":{"type":"boolean","const":true}},"required":["action","file","ca","days","subject_verified"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"grant"},"id":{"type":"string","pattern":"^\\*[0-9a-f]+$"},"fingerprint":{"type":"string","pattern":"^(?:[A-Fa-f0-9]{2}:?){19,63}[A-Fa-f0-9]{2}$"}},"required":["action","id","fingerprint"],"additionalProperties":false}]}` |
| `confirm_target` | Yes      | Repeat action and target separated by spaces. Targets: ACME name and domain, SCEP name and host, create template, sign CA and file, grant ID and fingerprint. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## manage_local_certificate_access

**Check an attached certificate card or issue a local SCEP challenge** · Risk: **dangerous**

Verify a known PIN once on an owned attached smart card, request card reinstall after recovery review, or create one SCEP challenge for 1 to 10 minutes. A wrong PIN can lock the card. Do not retry. The SCEP password stays on the router for secure local distribution. Use a trusted client and omit secrets from the reason.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"card-verify"},"pin_secret":{"type":"string","pattern":"^[0-9]{4,16}$"}},"required":["action","pin_secret"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"card-reinstall"},"pin_secret":{"type":"string","pattern":"^[0-9]{4,16}$"},"recovery_verified":{"type":"boolean","const":true}},"required":["action","pin_secret","recovery_verified"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"scep-otp"},"minutes":{"type":"integer","minimum":1,"maximum":10}},"required":["action","minutes"],"additionalProperties":false}]}` |
| `confirm_action` | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
