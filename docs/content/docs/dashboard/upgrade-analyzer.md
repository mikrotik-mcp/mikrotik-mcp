---
title: "Upgrade Analyzer"
description: "Check a saved router snapshot against a target release."
---

Open **RouterOS Intelligence → Upgrade Analyzer** (`#/upgrade-analyzer`). Check a saved router snapshot against a target release.

![Upgrade Analyzer on the isolated sample dashboard](/screenshots/upgrade-analyzer.jpg)

The preparation checklist is local to this view and resets when you switch routers. Checking a box records your own progress. It does not create a backup or verify the device.

Capture a fresh [snapshot](/docs/dashboard/snapshots), choose the router and a target with command data, then select **Check snapshot**. Inspect the flagged paths and the count of unparsed lines. Paths describe syntax coverage only. Review values, installed packages and board support independently. The analysis does not upload the export or change the device.

Open **Connections** on this page to verify the local Rosetta database and enable the Atlas tool module.
