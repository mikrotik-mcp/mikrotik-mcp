---
title: "Parallel Execution"
description: "Run one read across selected routers, four at a time."
---

Open **Fleet Operations → Parallel Execution** (`#/parallel-execution`). Run one read across selected routers, four at a time.

![Parallel Execution on the isolated sample dashboard](/screenshots/parallel-execution.jpg)

Select a router in the diagram to add it to the run. The labels show its planned batch and position. Expand **Read arguments** to edit the input. **Clear selection** removes all targets.

Choose **Read tool**, select routers in the target grid or selector, and supply JSON arguments without a device field. Check the target count before selecting **Read**. Each batch contains up to four concurrent reads. A failure stays attached to the affected router. Use [Result Explorer](/docs/dashboard/result-explorer) to inspect the response.

The Atlas module and each selected read must be allowed by the server policy. Rosetta is required only for reads that use the reference database.
