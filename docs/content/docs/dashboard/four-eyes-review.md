---
title: "Four-Eyes Review"
description: "Require a second administrator to review each protected change."
---

Open **Security & Governance → Four-Eyes Review** (`#/four-eyes-review`). Require a second administrator to review each protected change.

![Four-Eyes Review on the isolated sample dashboard](/screenshots/four-eyes-review.jpg)

Try **Same admin** and **Different admin** to see how independent review handles the two identities. This local example neither submits a request nor approves a change.

Open **Configuration → MCP Server** in Config Studio, set HTTP transport and configure the trusted JWT issuer, audience, verification key and role claim. Confirm the configuration and restart. Use separate subjects for each administrator. Enable **Four eyes** and review the policy. A different administrator must present an expiring admin JWT in the queue. An anonymous client cannot use independent review.

Use the authenticated dashboard or a trusted loopback connection. [RouterOS Atlas](/docs/dashboard/atlas) shows the current state and links to the related controls.
