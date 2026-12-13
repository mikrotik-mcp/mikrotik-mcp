---
title: "Logs"
description: "Search and follow live RouterOS logs across routers"
---

![A search for uplink across four simulated routers, with two messages starred](/screenshots/logs.jpg)

## Follow several routers

Open **Router configuration → Logs** (`#logs`). The default router starts reading immediately. Select more routers or choose **All**. **None** stops all reads and clears the displayed messages. **Reload routers** refreshes the available devices. With more than five routers you can search the picker by name.

The number next to a router counts buffered messages before filtering. The bars below it show the severity of its last 24 messages, newest on the right. Taller bars indicate more severe events. The table shows the corresponding severity labels.

## Investigate a change

1. Select the affected routers and enter a shared term such as `uplink`. Search matches literal text in messages, topics, original timestamps and router names, ignoring case. Search text stays in your browser.
2. Combine **Severity**, **Topic** and **Time range**. For example, choose **Warning**, **interface** and **Last 15 min**. A message with several severity tags uses the highest one. **Reset** clears all filters. Change **Newest first** to reverse the order.
3. Choose **Pause** to hold the current view. Open an entry to compare its original router time with your local time, copy the message or focus on **Only this router**. The drawer supports J and K to step through matches.
4. Star entries you want to compare, then choose **Starred** to see just those entries. **Export** downloads all current matches as newline-delimited JSON, including matches beyond the visible page. Each record includes the router, entry ID, original time, UTC time when available, topics, level and message.
5. Choose **Resume** to read new entries. The page deduplicates overlapping reads while retaining separate messages that have different entry IDs.

## History and timing

- Live mode polls the selected routers every 5, 10 or 30 seconds after each response, with up to four live reads at a time. Switching to a background tab suspends polling. A failed source keeps its last successful results and retries independently. Losing access removes its data on the next denied read.
- Each read requests up to 200 entries per router. **Load earlier** fetches the preceding page for each eligible router. **Show more** reveals another 100 already loaded results. The browser retains up to 1,000 entries per router. Stars disappear when entries leave this buffer, when you deselect a router or when you leave Logs.
- A busy router may rotate records between reads. If there is no overlap with the previous page, check the router for a gap warning. Once the router discards a boundary record, an earlier page may be unavailable. Use a dedicated log archive for continuous retention.
- The combined view uses the current UTC offset of each router. Clock drift, time zone changes and daylight saving transitions can affect historical ordering. Unrecognised timestamps retain their router text and are excluded from relative time filters.

## Access and privacy

Logs uses the dashboard authentication settings, the **Logs** module and the active `get_logs` device and tool scope. It works in read-only mode. The router must support RouterOS JSON serialization and allow log and clock reads. For MCP tool activity, open [Live Feed](/docs/dashboard/feed).

The dashboard masks common credential fields before display. Free-form messages can still contain sensitive information. Review downloads before sharing. Reading the page does not archive the returned log text in the MCP event store.
