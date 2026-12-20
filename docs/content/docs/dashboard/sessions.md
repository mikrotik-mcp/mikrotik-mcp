---
title: "Sessions"
description: "Follow a request through recorded tool calls, router commands and outcomes."
---

Open **Monitoring → Sessions** (`#sessions`). In **Workspace**, choose **New prompt** and describe the task without passwords or tokens. Select **Copy task prompt** and paste it into your MCP client. Copying a prompt does not start a router operation.

For a [fleet read](/docs/dashboard/atlas), ask the assistant to use `read_fleet` and name the routers. Inspect individual calls in the session timeline when recording is enabled. Check which routers answered and which calls failed before retrying. The fleet wrapper hides its combined payload from the audit body. The individual tool records follow the dashboard's capture and redaction settings.

Use **History** to search recent or archived sessions by request, router or tool. Choose detailed or compact layout, open the relevant session and filter the current timeline page. If a call is missing, check [Live Feed](/docs/dashboard/feed) and the configured retention period.

Use **Analytics** to change the activity range and chart metric. Inspect exported reports for identifying information before sharing them.

![Sessions workspace in an isolated dashboard](/screenshots/sessions.jpg)
