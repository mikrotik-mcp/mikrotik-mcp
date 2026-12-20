---
title: "Result Explorer"
description: "Compare the latest fleet response by device, status and content."
---

Open **Fleet Operations → Result Explorer** (`#/result-explorer`). Compare the latest fleet response by device, status and content.

![Result Explorer on the isolated sample dashboard](/screenshots/result-explorer.jpg)

**Explore sample results** shows example responses when there is no batch. Choose **Received** or **Failed** to narrow the results. Sample data stays separate from live reads.

Run [Parallel Execution](/docs/dashboard/parallel-execution) or [Query Builder](/docs/dashboard/query-builder) in this tab. Filter the latest response by status and device or content. Switch between table and JSON views. Refreshing the browser or clearing results discards the in-memory response. Returning to this page does not repeat the read.

The Atlas module and each selected read must be allowed by the server policy. Rosetta is required only for reads that use the reference database.
