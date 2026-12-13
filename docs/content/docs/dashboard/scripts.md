---
title: "Scripts"
description: "Distinguish saved scripts, active jobs and environment values on a router."
---

![Scripts dashboard with synthetic lab data](/screenshots/scripts.jpg)

Open **Router configuration → Scripts**. Choose the router and select **Scripts** to review the saved library. Check the owner, policy and source before running a script. An execution can change the router even if the script itself stays unchanged.

If another session saved a newer revision, reload it before retrying an edit.

Select **Jobs** to inspect active executions. Refresh just before stopping one and check its ID. Stopping a job does not delete the saved script or undo earlier changes. In MCP, use `list_script_jobs` and `stop_script_job`. Treat **Environments** values as potentially sensitive. See [Choose a RouterOS tool](/docs/guides/routeros-tool-selection).
