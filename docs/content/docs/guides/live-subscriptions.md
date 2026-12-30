---
title: Live MCP subscriptions
description: Follow tool activity, infrastructure events and interface rates over MCP. Replay an incident from a saved timeline.
---

Open [Network replay](/live-replay.html) to explore an example captured through the MCP SDK with simulated network events. The west router goes offline five seconds after a successful tool call. A configuration drift event on the east router resolves during that outage. Select **View change** to inspect the preceding call, then **Replay** to follow both routers. The viewer reads local files in the browser.

## Subscribe once, then read on change

Use the same initialized MCP connection for subscriptions, calls and reads. The server advertises `resources.subscribe` over stdio and Streamable HTTP. An HTTP client needs the session's GET event stream to receive server notifications and must respect the session idle timeout. When a session ends, initialize again and resubscribe.

1. Inspect `resources/list` and `resources/templates/list`. Read `mikrotik://live/devices` for the canonical device and interface URIs.
2. Install a handler for `notifications/resources/updated` before calling `resources/subscribe`. Subscribe first and take an initial `resources/read` to avoid a gap.
3. For each notification, read the URI again. Notifications carry just the URI. Several changes can share one notification.
4. Save the JSON text **before** calling `resources/unsubscribe`. The server discards the watch and its history on unsubscribe or disconnect. A duplicate subscribe keeps the existing watch.

This example takes a connected TypeScript SDK client. It makes a local inventory call to demonstrate the timeline without querying RouterOS.

```ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";

async function capture(client: Client) {
  const uri = "mikrotik://live/timeline";
  const updated = Promise.withResolvers<void>();
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) => {
    if (params.uri === uri) updated.resolve();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscribed = false;
  try {
    await client.subscribeResource({ uri });
    subscribed = true;
    await client.readResource({ uri });
    await client.callTool({ name: "list_mikrotik_devices", arguments: {} });
    timer = setTimeout(() => updated.reject(new Error("No live update")), 10_000);
    await updated.promise;
    const [item] = (await client.readResource({ uri })).contents;
    if (item && "text" in item) await Bun.write("timeline.json", item.text);
  } finally {
    clearTimeout(timer);
    client.removeNotificationHandler("notifications/resources/updated");
    if (subscribed) await client.unsubscribeResource({ uri });
  }
}
```

Use a dedicated client for the example. Installing a notification handler replaces the previous handler for that method. In an application, route notifications by URI in a single handler. The viewer accepts either the saved JSON or the SDK's complete read result.

Bun applications embedding the server can import `LIVE_RESOURCE_URIS`, the `LiveResourceUri` type and `getSubscribedResources(server)` from `@usex/mikrotik-mcp`. The latter returns this server instance’s active URI list.

## Choose a resource

All paths below start with `mikrotik://live/`. The history starts when you subscribe. Snapshot fields such as inventory and active sessions are also available without a subscription.

| Path                                   | What changes                                                                                                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devices`, `status`, `safe-mode`       | Configuration reload, server settings, active Safe Mode sessions, timeouts, commits, disconnects and rollback requests. A rollback request leaves the outcome unverified.           |
| `timeline`                             | Calls on this connection, Safe Mode, reachability, drift, alert transitions, audits, incidents, operations, WiFi and VPN counts, noteworthy log batches and observed link changes.  |
| `incidents`                            | Opening and closing events for reachability, alert rules, drift and monitored links, with nearby successful write calls.                                                            |
| `tools`, `changes`, `failures`         | Completed calls, non-read attempts, or failed operations and outages. A delegated call is recorded under the tool that ran. A successful call can be a preview or a host setting.   |
| `tool/{tool}`, `module/{slug}`         | One registered tool or a module from the catalog, for example `tool/list_interfaces` or `module/interfaces`.                                                                        |
| `device/{device}`                      | One enabled device's cached health, Safe Mode and observed events. Use the exact key encoded with `encodeURIComponent`.                                                             |
| `health`, `loss`                       | Existing health probes and TCP management path measurements. Unknown readings and empty samples indicate missing evidence. TCP loss pertains to the monitored management addresses. |
| `interfaces/{device}`                  | On-demand interface rates in bits per second, counters and observed link changes. See sampling costs below.                                                                         |
| `alerts`, `drift`, `attacks`, `audits` | Alert fire and resolve, baseline drift transitions, incident updates and scheduled audit changes selected for notification.                                                         |
| `rollouts`, `transactions`             | Action, phase, device when available and success for distributed changes.                                                                                                           |
| `wifi`, `vpn`                          | CAPsMAN radio and client counts, OpenVPN session counts from existing samplers.                                                                                                     |
| `logs`, `traffic`                      | Severity counts for new log batches and aggregate client rates from active dashboard streams. Missing rate evidence yields null.                                                    |

## Sampling costs and access

Only subscribing to `interfaces/{device}` starts new router reads. It shares the dashboard's single reader for that device. Each pass reads interface details and statistics sequentially, then waits two seconds. The first rate is null until a comparable sample exists. A read before subscribing does no I/O. Stop the watch to release the reader when its final viewer leaves. Link transitions appear in the same connection's incident and timeline feeds while it monitors those interfaces.

Interface sampling requires access to both `list_interfaces` and `get_interface_stats`. Device and tool filters apply to snapshots and events. Inventory, health, alerts and other feeds use their corresponding read permissions. The server checks authorization between interface commands. A disabled device, a narrower scope or an expired credential can end a watch. Reconnect or resubscribe after access returns.

The other resources listen to existing producers. Health, loss, CAPsMAN and OpenVPN data depend on enabled sampling. Log and traffic subscriptions never start log tails or reset accounting counters. An idle feed does not establish that a router is healthy.

## Read the evidence

Each URI retains its last 40 matching events in memory. A connection can hold 64 watches. Updates coalesce for 50 ms, with at most one send in flight per URI. Read `revision` for the watch version, `dropped` for evicted events, and `events[].sequence` for order across the connection. Filtered feeds can have gaps. Event times use Unix milliseconds. Tool events omit arguments, output, commands and error bodies. Treat device names, network addresses and identifiers as sensitive when sharing captures.

The `incidents` array links `openedBy` and `closedBy` to event sequence numbers. `durationMs` measures observed time between transitions. An absent close means the window has no matching closing event. The optional `precedingChange` points to the most recent successful non-read call on that device within five minutes. Check the original operation and device state before attributing cause. Use the dashboard's persisted history for investigations beyond the retained window.
