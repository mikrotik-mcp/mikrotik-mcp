---
title: "Logs"
description: "Follow RouterOS messages over WebSocket and search across routers"
---

![A Terminal-style search for uplink and four synchronized traces from simulated routers](/screenshots/logs.jpg)

## Follow several routers

Open **Router configuration → Logs** (`#logs`). The default router connects immediately unless this browser is paused. Select more routers or choose **All**. **None** disconnects every source and clears the view. **Reload routers** refreshes the available devices and reopens selected streams only while live. With more than five configured routers, search for unselected routers by name below the traces.

Each selected router has a WebSocket. The server opens a shared SSH `/log print follow-only show-ids without-paging` stream per router, reads the latest 200 entries once and reconciles messages received during that read. New entries arrive in small batches without periodic HTTP requests or repeated SSH reads. A background tab stays subscribed. Leaving Logs closes its subscriptions.

Scroll inside **Stream** to review messages while the column headings stay visible. Focus the message list and use **Page Up** or **Page Down** to move through long results. **Enter** and **Shift+Enter** in the search field bring the matching row into view inside the list. The router traces and the available router list each scroll independently when they fill their panel.

## Spot incoming messages

When a router sends new messages, a ring marks the latest affected interval on its trace. **+3** means three new messages arrived together from that router. A short sweep in the same colour highlights matching rows in **Stream**. The number can exceed the visible highlights because filters apply to the table and at most 12 rows light up at once.

Initial history, reconnect snapshots, duplicate entries and **Load earlier** do not trigger arrival cues. With reduced motion enabled in your system, the count and brief tint remain, without the moving trace, expanding ring or row slide.

## Compare routers over time

Each selected router has a trace on the same clock. Its colour also marks its messages in **Stream**. The number beside the router counts buffered messages in the displayed interval, before search or filters. Higher peaks indicate more messages. Amber points indicate warnings. Red points indicate errors or critical messages and take precedence over amber within the same interval.

- **5 min** shows 60 five-second intervals ending with the most recent update. **Buffer** scales the same 60 intervals to include the oldest timestamp in the loaded history. Quiet sources can open in **Buffer** automatically. Neither option requests more data.
- Move over a trace to see how many messages each router recorded in the same interval. Hover or focus a message in **Stream** to locate its timestamp and highlight its router.
- Click an interval or drag in either direction to filter messages from every selected router. The scale stays fixed while you drag, even if a new message arrives. Click the selected time chip to clear it.
- With a trace focused, use the left and right arrow keys to move, Enter or Space to select, and Escape to clear the selection.
- **Compact** shortens the traces and shows a single line per ordinary message. Open a row for the full text or choose **Expand** to restore the usual spacing.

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

## Pause log reads

**Pause** stops live subscriptions and cancels pending **Load earlier** requests in every Logs tab that shares this browser's dashboard storage. The server blocks new requests for that browser and closes the router's SSH log stream as soon as its last viewer leaves. Other browsers can keep watching. RouterOS continues writing its own logs.

While **Paused**, you can search, inspect and export the rows already in memory. **Load earlier** and automatic retries stay off. Reloading the page clears those rows but keeps the pause preference when browser storage is available. Switching pages, changing routers and refreshing the router list also leave reads paused.

Choose **Resume** to start reading again. The server supplies a fresh snapshot or the current shared snapshot. The dashboard does not collect a separate backlog for a paused browser. If the page says **Stopped locally**, check the connection and use **Retry pause** to confirm the hold on the server. A failed **Resume** leaves the page paused.

## History and connection health

- **Load earlier** explicitly requests up to 200 preceding entries per eligible router. **Show more** reveals another 100 loaded results. The browser retains up to 1,000 entries per router. Stars disappear when entries leave this buffer, when you deselect a router or when you leave Logs.
- A disconnected source retains its last successful results and retries independently after 1, 2, 4, 8, 16 and then 30 seconds. A new snapshot reconciles the buffered entries. A device access denial clears its data and stops retries. If a reverse proxy blocks WebSocket upgrades, enable them for `/api/logs/live`.
- When a full RouterOS buffer replaces its oldest entry, the live stream stays connected. Expiry notices update the server cache without adding empty messages or deleting entries already visible in your browser.
- Pausing or losing the connection while the router rotates records can leave gaps. If a new full page misses the previous head, check the router’s gap warning. Once the router discards a boundary record, an earlier page may be unavailable. Use a dedicated log archive for continuous retention.
- The combined view uses the UTC offset at connection time. Clock drift, time zone changes and daylight saving transitions can affect historical ordering. Reconnect after changing the router clock. Unrecognised timestamps are excluded from relative time filters.

## Access and privacy

Logs uses dashboard authentication, the **Logs** module and the active `get_logs` device and tool scope. It works in read-only mode. Live mode requires SSH, RouterOS JSON serialization, log following with record IDs, and permission to read logs and the clock. For MCP tool activity, open [Live Feed](/docs/dashboard/feed).

The dashboard masks common credential fields before display. Free-form messages can still contain sensitive information. Review downloads before sharing. Reading the page does not archive the returned log text in the MCP event store.
