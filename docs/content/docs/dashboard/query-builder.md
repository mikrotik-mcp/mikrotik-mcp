---
title: "Query Builder"
description: "Filter, group, sort and project router records with a visual query or jq."
---

Open **Fleet Operations → Query Builder** (`#/query-builder`). Filter, group, sort and project router records with a visual query or jq.

![Query Builder on the isolated sample dashboard](/screenshots/query-builder.jpg)

Use **Count by type** or **Smallest MTU** to try the pipeline on four sample interfaces. The preview uses the same filtering and aggregation code as the server. It never contacts a router. A preset replaces the current visual query.

Start with a tabular tool such as `list_interfaces`. Under **Visual**, add a condition on `type` with `eq` and `ether`, then sort by `name`. Inspect the generated query before reading. **Query** accepts structured JSON. **jq** accepts a bounded pipeline such as `.[:10]`. Filters apply separately to each router.

The Atlas module and each selected read must be allowed by the server policy. Rosetta is required only for reads that use the reference database.
