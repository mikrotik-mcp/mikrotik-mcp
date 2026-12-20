---
title: "Password Rotation"
description: "Plan startup password changes for dedicated REST accounts."
---

Open **Security & Governance → Password Rotation** (`#/password-rotation`). Plan startup password changes for dedicated REST accounts.

![Password Rotation on the isolated sample dashboard](/screenshots/password-rotation.jpg)

**Checks passed** counts devices that meet the local device prerequisites. Choose **Needs setup** to see missing requirements. The final review also checks the dedicated account and access policy.

Use one dedicated REST account per device and instance. Check SSH recovery, the host pin, key-only SSH and trusted REST TLS. Rotation cannot coexist with approval gates or read-only mode. Choose **Add account**, select a router and enter the REST username. Review the entire plan, type `ROTATE ON START` and save. No password changes during review or save. Each subsequent start of the selected service rotates the password and checks REST access. Remove every account and save to disable. Never share the same target account with another process.

Use the authenticated dashboard or a trusted loopback connection. [RouterOS Atlas](/docs/dashboard/atlas) shows the current state and links to the related controls.
