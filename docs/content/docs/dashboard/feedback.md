---
title: "Feedback"
description: "Triage recurring reports about tools, missing parameters and workarounds."
---

![Feedback dashboard with synthetic lab data](/screenshots/feedback.jpg)

Open **MCP workspace → Feedback** and filter reports by status. Select a report to read the affected tool, symptom and any suggested workaround. Multiple calls to `submit_feedback` can describe a single issue.

When feedback collection is disabled the API cannot accept a report. A saved workaround can be synced to knowledge memory when the integration is enabled. Check the tool schema and reproduce the smallest safe case before changing status. Review the fix against the reported input before marking a report resolved. Exclude credentials, device names and sensitive raw command output from examples.
