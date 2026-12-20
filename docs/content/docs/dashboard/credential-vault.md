---
title: "Credential Vault"
description: "Connect KeePass and review the source of each router identity."
---

Open **Security & Governance → Credential Vault** (`#/credential-vault`). Connect KeePass and review the source of each router identity.

![Credential Vault on the isolated sample dashboard](/screenshots/credential-vault.jpg)

Filter the inventory by **KeePass** or **Device config**. The meter counts imported routers. Each row also shows whether the configured device has an SSH pin and REST enabled.

Place a trusted KDBX file on the server. Enable **Import devices** and enter its absolute path, group relative to the vault root and a secret reference such as `env:MIKROTIK_KEEPASS_PASSWORD`. The master password stays on the server. **Review changes** checks the encrypted file and counts the selected entries. Save and reconnect MCP clients. Turning the import off removes vault-backed rows from the inventory. See [entry fields](/docs/dashboard/atlas#keepass-inventory).

Use the authenticated dashboard or a trusted loopback connection. [RouterOS Atlas](/docs/dashboard/atlas) shows the current state and links to the related controls.
