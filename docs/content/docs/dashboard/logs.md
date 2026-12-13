---
title: "Logs"
description: "Follow RouterOS messages over WebSocket and search across routers"
---

![A Terminal-style search for uplink and a five-minute timeline across four simulated routers](/screenshots/logs.jpg)

## Follow several routers

Open **Router configuration → Logs** (`#logs`). The default router connects immediately. Select more routers or choose **All**. **None** disconnects every source and clears the view. **Reload routers** refreshes the available devices and reopens selected streams. With more than five routers you can search the picker by name.

Each selected router has a WebSocket. The server opens a shared SSH `/log print follow-only show-ids without-paging` stream per router, reads the latest 200 entries once and reconciles messages received during that read. New entries arrive in small batches without periodic HTTP requests or repeated SSH reads. A background tab stays subscribed. Leaving Logs closes its subscriptions.

The number next to a router counts buffered messages before filtering. The bars below it show the severity of its last 24 messages, newest on the right. **Activity** groups buffered entries from all selected routers into five-second bars over five minutes, ending at the last update. Amber shows warnings and red includes errors and critical events. Select a bar to isolate its five seconds. Select it again or clear the time chip to restore the full range.

## Search like Terminal

Press **Ctrl+F** or **⌘F** to focus **Find in logs**. Search checks the message, topics, original timestamp and router name locally. The counter tracks matching entries. A row with several hits counts once.

| Control                      | Effect                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| **Aa**                       | Match case. The default ignores case.                                                   |
| **W**                        | Match whole words.                                                                      |
| `.*`                         | Treat the query as a regular expression. A bad pattern disables export until corrected. |
| Filter icon                  | Switch between matching entries only and surrounding context.                           |
| **Enter** or **Shift+Enter** | Move forward or backward through matches, wrapping at either end.                       |
| **Esc** in the field         | Clear the search.                                                                       |

## Investigate a change

1. Select the affected routers and search for `uplink`. With regular expressions enabled, try `uplink|ether1`.
2. Combine **Severity**, **Topic** and **Time range**. For example, choose **Warning**, **interface** and **Last 15 min**. A message with several severity tags uses the highest one. **Reset** clears all filters. Change **Newest first** to reverse the order.
3. Choose **Pause** to disconnect and hold the current view. Open an entry to compare its original router time with your local time, copy the message or focus on **Only this router**. The drawer supports J and K to step through entries.
4. Star entries you want to compare, then choose **Starred**. **Export** downloads the current filtered list as newline-delimited JSON, including entries beyond the visible page. With the search filter off, the export includes surrounding context. Each record includes the router, entry ID, original time, UTC time when available, topics, level and message.
5. Choose **Resume** to reconnect. The page deduplicates overlapping entries while retaining messages with different entry IDs.

## History and connection health

- **Load earlier** explicitly requests up to 200 preceding entries per eligible router. **Show more** reveals another 100 loaded results. The browser retains up to 1,000 entries per router. Stars disappear when entries leave this buffer, when you deselect a router or when you leave Logs.
- A disconnected source retains its last successful results and retries independently after 1, 2, 4, 8, 16 and then 30 seconds. A new snapshot reconciles the buffered entries. A device access denial clears its data and stops retries. If a reverse proxy blocks WebSocket upgrades, enable them for `/api/logs/live`.
- Pausing, reconnecting or a busy router rotating records can leave gaps. If a new full page misses the previous head, check the router’s gap warning. Once the router discards a boundary record, an earlier page may be unavailable. Use a dedicated log archive for continuous retention.
- The combined view uses the UTC offset at connection time. Clock drift, time zone changes and daylight saving transitions can affect historical ordering. Reconnect after changing the router clock. Unrecognised timestamps are excluded from relative time filters.

## Access and privacy

Logs uses dashboard authentication, the **Logs** module and the active `get_logs` device and tool scope. It works in read-only mode. Live mode requires SSH, RouterOS JSON serialization, log following with record IDs, and permission to read logs and the clock. For MCP tool activity, open [Live Feed](/docs/dashboard/feed).

The dashboard masks common credential fields before display. Free-form messages can still contain sensitive information. Review downloads before sharing. Reading the page does not archive the returned log text in the MCP event store.
