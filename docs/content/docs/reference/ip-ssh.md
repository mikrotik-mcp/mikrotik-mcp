---
title: "SSH Server"
description: "SSH server settings (`/ip ssh`) — TCP forwarding (jump-host/ProxyJump), crypto strength, password-vs-key policy, host-key regenerate/import/export."
---

## Tools

- [Get SSH Server Settings](#get_ssh_settings)
- [Configure SSH Server Settings](#set_ssh_settings)
- [Regenerate SSH Host Key](#regenerate_ssh_host_key)
- [Export SSH Host Keys](#export_ssh_host_key)
- [Import SSH Host Key](#import_ssh_host_key)

## get_ssh_settings

**Get SSH Server Settings** · Risk: **read**

Show the RouterOS SSH **server** configuration (`/ip ssh print`) — TCP forwarding policy (`forwarding-enabled`), cipher list (`ciphers`), `strong-crypto`, password policy (`password-authentication`) and the host key (`host-key-type`, `host-key-size`). This is the SSH SERVER's behaviour, separate from `/ip service ssh` (which only sets the SSH port and source-address ACL — see get_ip_service). Use this to check, for example, whether a router can act as an SSH jump host (`forwarding-enabled` must be `local` or `both`).

No tool-specific parameters.

## set_ssh_settings

**Configure SSH Server Settings** · Risk: **write-idempotent**

Update the RouterOS SSH **server** settings (`/ip ssh set`). Configure the `/ip ssh` submenu — pass only what you want to change:
• `forwarding_enabled` — TCP forwarding policy: `no` | `local` | `remote` | `both`. **Set to `local` (or `both`) to let this router act as an SSH jump host / bastion** for ProxyJump (`jumpVia`); `remote` allows reverse forwarding.
• `strong_crypto` — use stronger crypto: prefer 256-bit+ ciphers, bigger DH primes, stronger HMACs, and disable weak/legacy algorithms (recommended for hardening).
• `ciphers` — ordered AES list or auto with strong crypto enabled. Verify your client's support and keep a backup management session open.
• `always_allow_password_login` — allow password auth even when the user has an SSH public key set.
• `password_authentication` — yes, no or yes-if-no-key. Verify key access first.
• `host_key_type` — RSA, Ed25519 or an available ECDSA curve. Changing it regenerates the host key, so existing clients will see a changed key and must re-trust it.
• `host_key_size` — RSA host-key size in bits (e.g. 2048 or 4096); applies to `rsa` host keys.
Note: this is NOT the SSH port/ACL — for that use set_ip_service on the `ssh` service.

| Parameter                          | Required | Definition                                                                                                                                                                    |
| ---------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forwarding_enabled`               | No       | TCP forwarding policy. `local`/`both` are required for this router to be a jump host. `{"type":"string","enum":["no","local","remote","both"]}`                               |
| `ciphers`                          | No       | Ordered cipher list. For auto, enable strong_crypto first or in the same request. `{"type":"string","enum":["aes-gcm","aes-ctr","aes-gcm,aes-ctr","aes-ctr,aes-gcm","auto"]}` |
| `strong_crypto`                    | No       | Prefer strong ciphers/MACs/DH and disable weak ones (hardening). `{"type":"boolean"}`                                                                                         |
| `password_authentication`          | No       | Verify key access before disabling password logins. `{"type":"string","enum":["yes","no","yes-if-no-key"]}`                                                                   |
| `publickey_authentication_options` | No       | `{"type":"string","enum":["none","touch-required","verify-required"]}`                                                                                                        |
| `known_hosts_validation`           | No       | `{"type":"boolean"}`                                                                                                                                                          |
| `known_hosts_trusted_subnets`      | No       | Existing host key validation exceptions. An empty string clears all exceptions. `{"anyOf":[{"type":"string","const":""},{"type":"string","minLength":1}]}`                    |
| `always_allow_password_login`      | No       | Allow password login even when the user has an SSH public key configured. `{"type":"boolean"}`                                                                                |
| `allow_none_crypto`                | No       | Legacy setting, rejected on RouterOS 7.25+. Keep encryption enabled. `{"type":"boolean"}`                                                                                     |
| `host_key_type`                    | No       | Host key algorithm. Changing it regenerates the host key (clients must re-trust). `{"type":"string","enum":["rsa","ed25519","secp256r1","secp384r1","secp521r1"]}`            |
| `host_key_size`                    | No       | RSA only. This tool accepts 2048, 4096 or 8192 bits. `{"type":"number","enum":[2048,4096,8192]}`                                                                              |

## regenerate_ssh_host_key

**Regenerate SSH Host Key** · Risk: **dangerous**

Regenerate the router's SSH host key (`/ip ssh regenerate-host-key`), using the current `host-key-type`/`host-key-size`. WARNING: this changes the server's identity — EVERY existing SSH client will get a host-key-mismatch warning and must re-trust the router (remove its old entry from `~/.ssh/known_hosts`). Do this only when rotating keys or after changing `host_key_type`. It does not drop the current session.

| Parameter | Required | Definition                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reason`  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## export_ssh_host_key

**Export SSH Host Keys** · Risk: **dangerous**

Back up the router's SSH host keys locally. RouterOS requires sensitive permission and creates BOTH private and public files. Supply passphrase for an encrypted PKCS#8 private file. Never distribute the private file. Use a new root prefix and protect the files until removal.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key_file_prefix` | Yes      | New root filename prefix, for example myrouter. `{"type":"string","minLength":1,"maxLength":220,"pattern":"^[A-Za-z0-9_-](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$"}`                   |
| `passphrase`      | No       | Encrypt the private host key. Omitting this can leave a plaintext private key on the router. `{"type":"string","minLength":1,"maxLength":512}`                                    |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## import_ssh_host_key

**Import SSH Host Key** · Risk: **dangerous**

Replace the router's SSH host identity from a staged private key in PEM or PKCS#8 format. Verify the new fingerprint independently before trusting future connections. Keep the passphrase out of the audit reason.

| Parameter          | Required | Definition                                                                                                                                                                        |
| ------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private_key_file` | Yes      | Private-key filename on the router. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{Cc}]+$"}`                                                                   |
| `passphrase`       | No       | Passphrase for an encrypted private key. `{"type":"string"}`                                                                                                                      |
| `public_key_file`  | No       | Unsupported for host keys. Omit this legacy field. `{"type":"string"}`                                                                                                            |
| `reason`           | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
