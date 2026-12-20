---
title: "Approval Center"
description: "Set review thresholds and decide which requests may proceed."
---

Open **Security & Governance → Approval Center** (`#/approval-center`). Set review thresholds and decide which requests may proceed.

![Approval Center on the isolated sample dashboard](/screenshots/approval-center.jpg)

The draft panel shows which requests will wait under the selected threshold. Both write categories have the same approval rank. A request outside the approval threshold remains subject to device permissions.

Enable **Require approval**, choose the lowest risk to hold, set the validity window and select configured notification channels. Turn on queue persistence to retain decisions across restarts. A fresh queue can use a server-generated private key. Preserve `approvals.key` with `approvals.db` or keep the existing host key. Resolve active requests before switching storage. Use **Review changes** and **Save changes**. Approving a request permits one exact retry.

Use the authenticated dashboard or a trusted loopback connection. [RouterOS Atlas](/docs/dashboard/atlas) shows the current state and links to the related controls.
