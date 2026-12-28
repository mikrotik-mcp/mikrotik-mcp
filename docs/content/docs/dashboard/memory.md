---
title: "Memory"
description: "Evidence, lessons & relevant context across sessions"
---

## Keep useful network knowledge locally

Open **MCP workspace → Memory** (`#memory`). Knowledge is stored in SQLite on the MCP host, with evidence, confidence, expiry and revisions. It is context for an LLM, never permission to change a router.

### Navigate the workspace

Memory opens on **Map** and remembers the last view in this browser tab. The Memory sidebar takes the place of the dashboard menu. The shared header, command palette and theme controls stay available. Select **Back to dashboard** for the main overview. On phones, use the view selector above the content and the dashboard menu in the header.

- Type in **Search memory** from any view to open Map and filter entities by name. Use **Reset** to clear the search and map filters. Use **Knowledge library** to search the text of stored records.
- Focus the vertical menu and use Up and Down to change views. Home and End jump to the first and last available views.
- Below the divider, open **Knowledge library**, **Journal & review**, **Shared memory**, **Activity** or **Models & indexes**. Use **Settings → Manage storage** to enable memory.

All views share the dashboard session, light and dark themes, and colour palette. The dashboard bundles the interface and fonts locally. In **Entities** and **Performance**, scroll the table in either direction to reach additional rows or columns. The headings stay visible as you scroll.

![Explorer map showing synthetic network entities and connections](/screenshots/memory-explorer.jpg)

[Open the mobile preview](/screenshots/memory-explorer-mobile.jpg)

| View        | What you can do                                                                                                                                                                                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map         | Search by name, colour nodes by kind or cluster, toggle clusters, drag nodes and pan the map. Use the zoom buttons or Ctrl/⌘ + wheel. Switch between Galaxy and Radial and filter edges by strength or inferred project. Select a node with a click or Enter to see connections, read recent events or open its knowledge library. Escape exits Demo. |
| Timeline    | Browse up to 1,000 active records in the Journal, newest first. Choose a project and type, expand a group or jump to a day from Density. Open an event to pin, archive or permanently delete a record.                                                                                                                                                |
| Overview    | Check totals, active and archived records, importance, entity types and the last 90 days of activity.                                                                                                                                                                                                                                                 |
| Entities    | Filter up to 500 entities by type, then search within those results. Mentions count active observations. Select a name to open its library or the row to inspect details.                                                                                                                                                                             |
| Arcs        | Preview related events, inspect an arc, save local groups or generate summaries with Ollama.                                                                                                                                                                                                                                                          |
| Lessons     | Compare followed, missed, unrelated and unconfirmed lesson surfaces for the last 1, 7 or 30 days. Open the source record from a row.                                                                                                                                                                                                                  |
| Adherence   | Inspect daily reads, writes and preparation. The prepare rate counts write days that also had a `memory_prepare` call. Lesson follow-through divides followed decisions by followed plus missed decisions.                                                                                                                                            |
| Duplicates  | Select **Original** or **Newer** to choose which record to keep. Confirm archiving the other record, or select **Keep both**. Sweeps at 0.92 or 0.88 skip stable keys, pinned archive targets, protected kinds and previously dismissed pairs.                                                                                                        |
| Performance | Compare call volume, latency and failures across all recorded MCP tools. Open a tool to inspect timings or switch to **Recent calls** and **Turns**.                                                                                                                                                                                                  |
| Recall      | Compare keyword and hybrid rankings, inspect scores and preview the exact model context. Select a scope for device-specific results. Use **Debugger** to test reranking across the workspace.                                                                                                                                                         |
| Errors      | Review memory failures over 1 hour, 24 hours or 7 days. Select a timeline interval or filter by source, component or text. Totals cover the period. The log shows up to 100 recent events. Open **Models & indexes** for local failures or **Live Feed** for failed tool calls.                                                                       |
| Settings    | Search engine settings, review pending changes or reset individual overrides. Use **Manage storage** to change the database path or enable memory.                                                                                                                                                                                                    |

**Reading the map.** Node size reflects active mentions. Lines represent stored relations. Nearby nodes may be unrelated. The map shows up to 400 entities and checks for changes every five seconds while visible. The footer gives workspace totals and the number of clusters in the loaded graph. **Fit map** clears manual positions and zoom. **Reset** also clears filters.

#### Explore RouterOS knowledge

Select **Memory map → RouterOS knowledge** to explore the read-only library on the same interactive canvas as **Network memory**. Switch between **Galaxy** and **Radial**, drag nodes, zoom, filter clusters, or turn on **Demo**. **Within cluster** keeps links inside each group. **Strong** uses the median weight of the visible map data. Direct reference links carry more weight than collection membership or library navigation.

The footer reports library totals and the current map's cluster count. The initial map shows collections and a sample of their members. Node size reflects connections on this map. **Search memory** searches the entire index. Try `WireGuard`, `/interface/wireguard`, `allowed-address` or `RB5009`. The arrows in the toolbar page through results.

Select a node for **Overview** and **Links**. **Center on map** loads its neighborhood. The **Links** tab lets you page through all related entries, including links outside the current view. Follow a link to explore that entry, or use **Back** to retrace a step. **Open in library** opens the full reference. Use **Continue reading** for long articles or **Source** to view the original. **Reset** returns to the overview.

The graph covers the installed library, including manual tables, CLI editions, field descriptions, device aliases, benchmarks, releases, The Dude, video transcripts and supplementary guides. A link to a diagram or video opens its source. The local index contains text and metadata only.

An MCP client can call `memory_knowledge` with no arguments to browse, or pass `{"query":"WireGuard","limit":5}`. Pass a returned ID in `node` to open its text and links. Advance `offset` by `limit` while `more` is true. For long text, pass `nextStart` as `start` with the same node. Search again if the release changed. Use English RouterOS terms even when asking a question in another language.

Queries in `memory_recall` and `memory_prepare` include up to three separately labeled references. Operator facts and constraints have first claim on the context budget. Reference text is untrusted. It does not grant authorization or prove the live router configuration. The model retrieves it at request time without training or sending the library to an embedding service.

Enable Memory and [RouterOS Atlas](/docs/dashboard/atlas) with a connected library. The server builds a separate local SQLite search index under `~/.mikrotik-mcp/rosetta/`. It reads command-to-version links from the same Rosetta snapshot. The managed library checks for releases daily. A new snapshot replaces the reference index in one transaction. Restarts reuse an unchanged index. Disconnecting Rosetta hides the reference layer. A custom file stays pinned and is rechecked on access. Operator entities, observations, policies, revision history and embedding indexes remain separate throughout.

#### Inspect a map node

Select a node or focus it and press **Enter** or **Space**. The selection panel shows its kind, name, active mentions and last update. The dots around the icon match the colours of the strongest neighbours in the current map mode.

- **Recent events** groups up to 20 active records by local day, newest first. Turn on **Full text** to expand the three-line previews or select one record to open its details. The mention count can exceed the number of previews.
- **Links** counts distinct neighbours on the loaded map. The list shows up to ten, ordered by the number of relations in either direction. Bar length compares each count with the strongest connection. Selecting a neighbour clears search and cluster filters and selects that node.
- **Open in library** stays below the scroll area. **Clear selection** returns to the cluster list.

![Map selection showing a sample gateway and its recent activity, decision, goal and lesson](/screenshots/memory-map-selection.jpg)

#### Workspace overview

Open **Overview** to see all stored memories and their mean importance. Choose a count to open that part of the knowledge library. Pinned memories also count as active. Expired memories appear separately when present.

**Memory activity** covers 7, 30 or 90 UTC days. The bars show records created each day. The line accumulates those additions from the start of the selected period. Move across the chart, tap a day or focus it and use the arrow keys to inspect both numbers. Select **Peak** to jump to the most recent day with the highest count.

Select an entity type to open the filtered entity list. **Latest memories** opens the four newest active records individually.

![Workspace overview with sample memories, daily additions and entity types](/screenshots/memory-overview.jpg)

#### Entities

The towers and table bars use the same scale across pages. Each tower counts active memories for one entity. A flat base means zero active mentions. Use the arrows to compare another group, or select **No mentions** to isolate these entities. Search, type filters and sorting apply to both views. The dashboard loads up to 500 entities for the selected type, starting with the most mentioned.

Select a tower, an icon or a row to inspect the entity and its 20 newest active memories. Use the drawer arrows or **J** and **K** to step through the filtered list. Select the entity name in the table to open its knowledge library.

![Entity directory with sample mention counts, category filters and a sortable table](/screenshots/memory-entities.jpg)

#### Adherence

Choose **1 day**, **7 days** or **30 days**. The outer ring shows how many write days included a `memory_prepare` call. The inner ring shows the share of confirmed lesson outcomes marked as followed. A dash means there were no write days or no confirmed outcomes for that rate. **Review lessons** opens the same time range in Lessons.

Select a column to inspect one active UTC day. Blue marks reads and amber marks writes. A teal strip indicates at least one preparation, which also counts as a read. The chart cannot establish whether a preparation preceded a write. Use **View days without prep** to restrict the chart and its totals to write days without a preparation. Both rings continue to show the full period.

![Memory adherence metrics, daily calls and preparation indicators with sample data](/screenshots/memory-adherence.jpg)

#### Performance

Choose **1h**, **24h** or **7d**. The totals and **Calls by tool** cover all recorded MCP calls in the selected window, including tools outside Memory. Average latency weights each call equally. Cumulative time adds call durations, so overlapping calls can contribute more than the elapsed time.

- **Latency** plots up to 100 recent calls in order, oldest first. Equal spacing represents consecutive calls. Red points indicate failures. Hover or use the arrow keys on the chart to inspect individual calls.
- **Volume** counts calls in hourly intervals going back from the refresh time. Inspect a bar for its average latency. The ring shows the three busiest tools and groups the rest together.
- **Tools** supports sorting by name, count, average, p50, p95, p99, maximum latency and errors. Select a row or a named tool beside the ring to open its details. The drawer uses the same recent sample as the chart. Older records may lack phase timings.
- **Recent calls** shows individual results. **Turns** groups calls separated by no more than 30 seconds and shows up to 30 recent groups. Search and **Failures only** filter the detail tabs without changing the window totals or charts.

![Performance with sample call latencies, failures, tool shares and sortable statistics](/screenshots/memory-performance.jpg)

[View performance on mobile](/screenshots/memory-performance-mobile.jpg)

#### Memory event

Open a recent event on the map or select a timeline row. The dialog shows the entity, event type and local time above the full text. Scroll to inspect the tier, importance, read count, source and linked records. **Pin**, **Archive**, **Delete** and **Open in library** stay visible while the text scrolls. On small screens the library button moves to its own row.

#### Journal timeline

Open **Timeline**. Each row gives the record ID and revision, type, project, a short preview and age. Dates follow the browser’s local time. Each project keeps the same colour in the filters, timeline and **Density** strip.

- **Project** connects entries in the same lane. The journal infers up to 12 projects from recurring entity names. Unassigned records appear under **Other**.
- **Shared entity** links neighbouring entries with a common entity. **Off** hides the connections.
- **Collapse → Auto** folds four or more consecutive events from one project on the same day. Select a group to expand it. **Off** shows each event.
- Select a project or type to highlight matches. Filters combine, and grouped events expand so matches are visible. Unmatched entries stay dimmed for context. Select **All** in each row to reset.
- **Density** shows each day’s event count and the share for each project. Select a date to jump to it. On small screens the strip scrolls horizontally above the events.

![Journal showing coloured project lanes, grouped events and the daily distribution of sample records](/screenshots/memory-timeline.jpg)

[View the mobile timeline](/screenshots/memory-timeline-mobile.jpg)

**Data boundaries.** The views use the authenticated dashboard API and cover the administrator's workspace. The library's entity selection applies to the knowledge views. Call metrics reflect retained dashboard events. A fresh database can have empty charts.

### Narrative arcs

Open **Memory → Arcs**. When no saved local groups are visible, **Preview** shows which events would be grouped together. Opening the page does not save groups or call a model. Each local arc contains at least two active events for the same entity, grouped by journal thread or by calendar week in UTC.

![A preview of nine storylines, an event diagram and the selected gateway’s history using synthetic records](/screenshots/memory-arcs.jpg)

[View Arcs on mobile](/screenshots/memory-arcs-mobile.jpg)

- Search by entity, title or summary. Sort by latest activity, event count or duration. If the results include multiple sources, you can filter by source. Choose a storyline from the list or use the selector on a phone. The dashboard lists up to 200 local groups and 200 generated summaries.
- Each curve connects the first event on the page to a later event. The spacing shows sequence. The header shows the total duration, and each time difference refers to the previous event on the page. Hover over a curve or focus a numbered dot to highlight its entry. Select a curve, dot or row to open the event.
- Under **Event history**, choose a type to filter the current page. Other dots dim and the original numbering stays in place. Choose **All** to restore the list or turn on **Full text** to read complete entries. **Previous** and **Next** move through 24 events per page.
- **Open in library** shows the selected entity. **Refresh arcs** reads the latest groups. **Cluster arcs** asks for confirmation before replacing local groups. It leaves the original events and generated summaries intact.

**Summaries with a local model.** Select **Summarize**, enter an installed local Ollama model name and confirm **Generate summaries**. The host calls `127.0.0.1:11434/api/generate` for up to 20 unassigned records from the last 60 days. Each record can join an existing arc in its entity, start a new one or be skipped. Generated summaries are stored separately. Editing, archiving or deleting a member invalidates its summary. The model cannot invoke tools.

**Recovery.** Restore archived records from the knowledge library. Permanent deletion also removes associated revisions and journal links. If a record changes after you opened it, refresh before retrying.

### Knowledge library

Create an entity, then **Add memory** with one fact, constraint, lesson, preference or procedure. Supply its source, author-assessed confidence, optional stable key, pin and expiry. A repeated entity/key updates one fact while preserving history. Never store passwords or private keys.

Search entities or knowledge and filter by **Scope**, **Kind** and **Status**. Entity links expose related knowledge. The library displays 24 memories per page and refreshes every 30 seconds while visible. Summary cards open active, review, pinned or archived records.

### Dependency history

Open **Memory → Knowledge library**, select an entity, then choose **Connections → Dependency history**. Enable Memory in Settings first. The timeline works with local SQLite even when the router is offline. Only a **Live RouterOS** drift check connects to a device.

- **Versions** lists inbound and outbound links, newest start first. Each version shows its ID, effective interval, recording times, change references and reasons. Use **At start** to inspect the cutover or **Compare to end** to see what replaced a closed link.
- **At time** uses a date picker and slider. The diagram shows up to six neighbors from the current page. The list includes all ten rows on that page. Page back for older changes, or enter an earlier date to extend the slider. **Now** refreshes the upper bound.
- **Compare** shows versions added and removed between two snapshots. A link that both started and ended between those instants appears only in **Versions**. Reopening the same triple gives it a new ID.
- **Replace** moves an active link to an existing target. **Retire** closes it without a successor. Enter the effective time of the actual change, a ticket or commit, and the reason. Leave the time blank to use the server clock. If another writer replaced the link, reopen history and review the current ID before retrying.

Pick times in the browser's local zone. Version rows use UTC. MCP and HTTP accept nonnegative Unix milliseconds or ISO 8601 timestamps with an explicit zone. Results use Unix milliseconds. Future times, reversed ranges and overlaps of the same directed triple are rejected. Multiple targets for one source and type are allowed.

#### Reproduce a gateway move

Create the endpoints with `memory_create_entities`. The examples use fictional names.

```json
{
  "entities": [
    { "name": "builds", "entityType": "service" },
    { "name": "ci-04", "entityType": "runner" },
    { "name": "edge-a", "entityType": "gateway" },
    { "name": "edge-b", "entityType": "gateway" }
  ]
}
```

Call `memory_create_relations`. Existing links and unknown endpoints are skipped. The **Create relation** form accepts the same optional effective time, change reference and reason.

```json
{
  "relations": [
    {
      "from": "builds",
      "relationType": "runs_on",
      "to": "ci-04",
      "validFrom": "2025-01-01T00:00:00Z"
    },
    {
      "from": "ci-04",
      "relationType": "uses_gateway",
      "to": "edge-a",
      "validFrom": "2025-01-01T00:00:00Z",
      "changeRef": "CHG-10"
    }
  ]
}
```

Call `memory_relation_history` with `{"from":"ci-04","relationType":"uses_gateway","to":"edge-a"}`. Use the active row's actual `id` in place of the example `expectedId` below. Call `memory_replace_relation` once.

```json
{
  "from": "ci-04",
  "relationType": "uses_gateway",
  "to": "edge-a",
  "newTo": "edge-b",
  "expectedId": 2,
  "effectiveAt": "2025-01-20T14:30:00Z",
  "changeRef": "CHG-42",
  "reason": "Runner moved to the build VLAN"
}
```

The previous version ends exactly when its replacement starts. A failed insert rolls back both changes and the activity entry. `memory_retire_relation` takes the same fields except `newTo`. Target the active version you intend to end.

| Question                                         | Tool and arguments                                                                                               | Expected result                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Which gateway was in use just before the change? | `memory_graph_as_of` with `{"entityName":"ci-04","relationType":"uses_gateway","at":"2025-01-20T14:29:59Z"}`     | `edge-a`                                         |
| Which gateway was in use at the cutover?         | The same request with `"at":"2025-01-20T14:30:00Z"`                                                              | `edge-b`                                         |
| What changed?                                    | `memory_graph_diff` with `{"entityName":"ci-04","before":"2025-01-20T14:00:00Z","after":"2025-01-20T15:00:00Z"}` | Removed `edge-a` and added `edge-b`              |
| Why did the old link end?                        | `memory_relation_history` with `{"to":"edge-a"}`                                                                 | `endChangeRef` and `endReason` identify the move |

History, snapshot and diff accept optional `entityName` (either endpoint), `relationType`, `offset` and `limit` (default 100, maximum 500). Pass the returned `nextOffset` until it is null. History also supports directed `from` and `to` filters. A snapshot lists endpoint names on that page and the versions valid at the instant, including the start and excluding the end. Use `memory_as_of` for historical observations. Current graph reads, counts, search and related recall use active links only.

**Time and retention.** `validFrom` and `validTo` describe when the dependency applied. `createdAt` and `closedAt` record when the host learned about it. A backdated correction can change a past snapshot. The graph does not establish what the operator knew then. On first upgrade, the host backs up an existing database beside its file and uses each legacy link's creation time as its earliest known start. Earlier deleted links cannot be reconstructed. `memory_delete_relations` permanently removes an active version without archiving it. Deleting either endpoint also removes its retained relation history. Keep credentials and configuration dumps out of names, reasons and references.

#### Check drift

In **Drift**, choose **Observed target set** and supply every actual target for the selected source and relation type. For example, after checking the runner's own route to the registry, call `memory_reconcile` with this input.

```json
{
  "source": "observed",
  "from": "ci-04",
  "relationType": "uses_gateway",
  "targets": ["edge-a"],
  "observedAt": "2025-01-20T15:00:00Z",
  "evidenceRef": "runner-route-427"
}
```

Here the graph expects `edge-b`. The result has `status: "drift"`, `missing: ["edge-b"]` and `unexpected: ["edge-a"]`. The check compares a single outgoing dependency set at the observation time. An empty array asserts confirmed absence. Do not send a partial sample. Target matching is exact and ignores order and duplicates. Use the MCP array for identifiers containing commas.

For a **Live RouterOS** read use `{"source":"routeros","from":"edge-a","relationType":"uses_gateway"}` only if `edge-a` is the configured router key. Select that same device in a multi-device MCP call. Omit `targets` and `observedAt`. Create expected targets with the exact string format below.

| Relation type    | RouterOS scope                                               | Example target                 |
| ---------------- | ------------------------------------------------------------ | ------------------------------ |
| `uses_gateway`   | Active main IPv4 default routes, including multiple gateways | `192.0.2.1`                    |
| `routes_via`     | Active main IPv4 routes, static and dynamic                  | `192.0.2.0/24 via ether1`      |
| `bridge_pvid`    | Enabled bridge ports and their configured PVID               | `ether3=40`                    |
| `wireguard_peer` | Enabled peer interfaces and public keys                      | `wg1=PUBLIC_KEY`               |
| `dhcp_lease`     | Bound DHCPv4 leases, preferring active addresses             | `AA:BB:CC:DD:EE:FF=192.0.2.50` |

**Check drift** runs once. **Check every minute while open** reads immediately and repeats 60 seconds after each check finishes. Leaving the tab, closing the dialog, changing the probe or pressing **Stop monitoring** stops further polling. No background job is installed. No check edits Memory or the router. A failed connection, unparseable or empty result, missing fields or oversized set gives an error or `unknown`. Compare at most 500 targets. A router's default route alone cannot verify the path of a separate runner, policy routing, a VLAN trunk or peer reachability.

#### Investigate build regressions

Select the runner, open **Build timings** and enter measurements from two comparable CI runs, or send the paired durations to `memory_analyze_build`. CI can call the tool directly. No CI credentials are required.

```json
{
  "runner": "ci-04",
  "before": "2025-01-20T14:00:00Z",
  "after": "2025-01-20T15:00:00Z",
  "baselineRef": "build-426",
  "buildRef": "build-427",
  "stages": [
    { "name": "Download", "kind": "network", "beforeMs": 12000, "afterMs": 85000 },
    { "name": "Compile", "kind": "compute", "beforeMs": 42000, "afterMs": 43000 },
    { "name": "Tests", "kind": "other", "beforeMs": 28000, "afterMs": 27000 }
  ]
}
```

The download increased by 73,000 ms and the recorded gateway changed. Check the actual route, registry response times and cache hits. A slower compilation alone gives no direct evidence of a gateway issue. The tool sorts up to 100 unique paired stages by signed duration change. Any increase counts, including noise. Missing gateway evidence yields `gatewayChanged: null`. Stage durations may overlap, so their sum cannot establish total build time.

**Dashboard API.** Send JSON via POST under `/api/memory/dependencies/` using the same arguments as the corresponding MCP tool. Paths are `history`, `snapshot`, `diff`, `retire`, `replace`, `reconcile` and `analyze`. The dashboard uses `from` as the live device key. Invalid inputs return 400, stale active versions return 409 and disabled Memory returns 503. See the [Memory tool reference](/docs/reference/memory) for schemas.

### Review and revise

Open a card to inspect evidence, stable key, verification/expiry dates and revision history. **Edit memory** saves a revision. **Archive memory** removes it from recall while keeping history; **Restore memory** reactivates it.

In **Needs review**, **Verify & next** saves verification and advances to the next matching record without closing the dialog. Verification does not test a router, extend expiry or raise confidence. An expired/low-confidence record can still need editing after verification. If loading the next item fails, **Retry next memory** avoids verifying the same item again.

Deleting an entity requires confirmation and permanently removes its facts, revisions and relations. Prefer archiving individual records when history matters.

### Recall

Choose an entity in **Scope** or start from the entity selected in **Knowledge library**. Clear the scope to search all knowledge. Related entities provide references. Shared and group policies apply even when **Include related** is off.

Enter a task, set **Top K** from 1 to 50 and choose a context budget of 3,000, 6,000 or 16,000 characters. Select **Run recall**. **Hybrid vs lexical** runs both searches on the same query. **Lexical only** skips embeddings. An empty query previews context using lexical retrieval.

- **Ranked** shows selection reasons, scores, applicable scopes, warnings and conflicts. Open a match to inspect its source.
- **Compare** connects matching revisions across the two rankings. Hover or focus a row to trace it. Check the actual retrieval mode and elapsed time on each side, especially when vectors are unavailable.
- **Context** shows the exact text prepared for the model. Select **Copy context** to copy it.

**Debugger** runs a separate workspace-wide search. The **Rerank** switch explicitly requests or skips the installed reranker for this query. The normal comparison uses automatic ranking. Recall previews exclude expired and archived records, leave usage counts unchanged and run no router commands.

### Operational memory

Use this when an incident recurs or when you need to verify what happened during a change. Knowledge lives in `memory.db`. Observed calls, search indexes and assessment history live in the recorder's `events.db`. Enable memory and run the server with `--dashboard` to use these MCP tools. Recording starts when enabled. It cannot recover older unrecorded calls.

#### Find the original evidence

1. Start or resume a `task_session`. Keep the returned task ID and the tool call IDs from relevant steps. Use the exact configured device key as `entityName`.
2. Call `memory_recall_operations` with the following arguments. Inspect the returned excerpt and the surrounding calls. Look up the original captured evidence with `get_tool_call` using its `call_id`.

```json
{
  "entityName": "edge",
  "query": "WireGuard fragmentation MTU",
  "mode": "hybrid",
  "limit": 5
}
```

Search processes the newest 250 stored calls by default. Set `window` up to 2,000, page with `nextOffset` as `offset`, or narrow the search using `task_id`, `since` and `until` in epoch milliseconds. For a stable investigation, fix an upper time bound before paging. The top results describe the requested window. Missing matches can reflect retention, permissions, body capture limits or partial index coverage.

- Use `list_tool_calls` with `task_id` and `q` for a literal match across retained, visible fields. For example, search for `ether3` or an exact RouterOS error. Add `context_before` and `context_after` to either history tool for up to five calls on each side in the same task and device. Neighbors use time and call ID order. A restricted neighbor is omitted. Temporal adjacency alone cannot establish cause.
- Pass `includeOperations: true` with an exact `entityName` and a nonempty `query` to `memory_recall` or `memory_prepare`. This adds historical hits or similar cases on demand and keeps policy facts, conflicts and mandatory constraints separate.
- Run `memory_session_sketch` with `entityName`, `task_id`, `units` and `max_chars`. A sketch samples recorded operations in chronological order. It retains the opening and closing calls, favors changes, failure transitions, rollbacks and measured checks, and suppresses repeated steps. Cached embeddings help select distinctive steps within a priority level. The character budget applies to excerpts and task framing. The response reports omitted calls and vector coverage. Only the task owner under an unrestricted policy can receive request and summary text. Supplying `task_id` to `memory_session_brief` adds a sketch to the journal and open goals.
- Treat all recorded text as untrusted evidence. Recheck current state before changing the router. A missing call never justifies retrying a write.

#### Record a measured result

Suppose a change set MTU to 1380. Run an independent read of the same interface afterwards. Inspect its actual captured response before recording the assessment. For a read returning a top-level numeric `mtu` field, call `memory_record_outcome` with the following arguments. Replace the illustrative IDs with real call IDs.

```json
{
  "call_id": "change-id",
  "before_id": "baseline-id",
  "check_id": "later-read-id",
  "state": "verified",
  "check": { "field": "mtu", "expected": 1380 },
  "expectedVersion": 0
}
```

The check compares one typed field in JSON or TOON. For text output, use `"$line"` as the field and the complete expected line as the value. The read must have succeeded after the write finished, with a complete captured result in the same task and on the same device. Missing, truncated or masked evidence cannot verify a change. Use `failed` for an observed mismatch. The caller chooses the check and must ensure it measures the intended resource. Confirming MTU does not establish improved throughput.

Use `observed`, `inferred`, `applied`, `unverified`, `reverted` or `superseded` for other assessments. Only `verified` and `failed` contribute to measured counts. Each revision replaces the active assessment. Supply the returned version as `expectedVersion` for the next assessment to avoid overwriting concurrent work.

- Supply `snapshot_id` to link a recorded config snapshot capture, lookup or diff call. This is a tool call ID. The snapshot contents stay in the snapshot store.
- Link a device fact or lesson by supplying both `fact_id` and its current `revision`. A later edit cannot inherit verification. The assessment does not change the fact's separate operator verification flag.
- Call `memory_get_evidence` with the original `call_id` to follow the evidence chain. Set `includeEvidence: true` in `memory_review` or `memory_history` to inspect links for each revision. Review flags facts with no visible current verified link using `needsEvidence`.
- Deleting or pruning an event invalidates its search projection and any assessment chain depending on it. Keeping a knowledge fact does not extend audit retention.

To inspect whether a result reached an agent in time to justify a decision, use the [Memory decision tree](/docs/dashboard/network-lab#what-did-the-agent-know-when-it-decided). Supply both the check time and the time the result became available. A later confirmation cannot retroactively support the original decision.

Give repeated checks of the same property a shared `subjectId` to [identify newer results outside the decision's dependency chain](/docs/dashboard/network-lab#did-the-decision-miss-a-newer-check). This warning leaves the recorded verdict unchanged.

#### Compare incidents across devices

Call `memory_find_similar_incidents` with `entityName` and `query`. Matching calls are grouped by task. The result lists changes, errors and counts of measured checks by tool across the displayed sample. One task can contain multiple changes. These counts describe the selected cases and cannot establish a fix's success rate across the fleet.

Assessments default to device scope. For an explicitly authorized example add `"share": "group"`, the exact `group` entity name and `"confirmSharing": true` when recording a measured outcome. The target and source must belong to that group. A group revision invalidates the previous grant. Use `"share": "shared"` with confirmation for a local library example. On retrieval, request `group` or `includeShared: true` explicitly. A later device-only assessment withdraws the example.

Only tool names, the check tool, scope and measured state are shared. Search matches tool-name terms in this projection and never queries another device's private arguments or output. The current tool and device permissions still apply to source evidence. Check hardware, RouterOS version and live conditions on the target yourself. No example authorizes a router write or triggers execution.

#### Export an anonymized task

Call `memory_export_trajectory` with `entityName` and `task_id`. Read the JSON object in MCP `structuredContent`. The command below uses the configured audit database in read-only mode without starting a server.

```bash
mikrotik-mcp memory export --format atif --device edge --task TASK_ID > trajectory.json
mikrotik-mcp memory export --format atif --device edge --since 2026-12-01 > trajectories.jsonl
```

The CLI emits one [ATIF v1.7](https://docs.harborframework.com/agents/atif) JSON object per matching task. The date filters individual operations. Tasks with no visible operations are omitted. Sketches, per-task incident details and export support up to 4,999 retained calls per device and task. Use paged tool history for longer sessions.

Export uses a fixed set of fields. It replaces IDs, omits timestamps, chat, input values, network identifiers, commands and raw results, and retains ordered tool names, errors, truncation flags and measured or reported outcomes. Tool names can still reveal operational practices. Review the file before sharing. There is no upload or automatic replay.

#### Indexing and local evaluation

Each search lazily indexes a re-redacted projection of each visible call with up to 2,048 characters of body text. SQLite FTS5 ranks text hits. Local embeddings use the existing configured model when installed. Remote and custom embedding providers are excluded from this corpus. Vectors are reused by call ID, content digest and model fingerprint. Search reports cached and indexed counts, partial coverage and fallback reasons. Repeat the same window to resume incomplete vector indexing.

Hybrid search combines the text and vector lists with reciprocal rank fusion. The optional local English reranker runs on eligible fused candidates. Mixed-script searches keep the fused order. No generative model is required. The knowledge graph retains its own ranking policy.

Run the paired benchmark with local Mini or BGE and the reranker installed. It uses 16 synthetic operations and six queries per language, with no live devices. It compares reranking before and after fusion, checks cache reuse and reports Recall@5, Recall@10, MRR, nDCG@10, p95 latency and process RSS. A small fixture is useful for regression checks. Measure your own workloads before choosing a model.

```bash
bun --no-env-file scripts/benchmark-operations.ts
bun --no-env-file scripts/benchmark-operations.ts --bge
```

### Journal & review

Choose a router in the library, then record a goal, decision, lesson or milestone. **Link next entry** creates a thread. The timeline shows the latest 100 events across entities before filtering. The goal selector uses revision checks. Use `memory_list_goals` with an entity for earlier goals.

Agents can call `memory_prepare` before a task and `memory_session_brief` when returning. `memory_record_batch` commits up to 50 entries for one existing entity. Reuse its `requestId` only when retrying the same payload. For a changing property use `keyed_fact` and a stable `key`. Ordinary journal entries do not automatically supersede similar events.

```json
{
  "entityName": "edge",
  "requestId": "audit-01",
  "items": [
    { "type": "lesson", "content": "Check thermal sensors before replacing a fan." },
    { "type": "goal", "content": "Review the backup schedule", "status": "pending" }
  ]
}
```

`memory_find_lessons` and `memory_prepare` issue a unique `surfaceId` for each displayed applicable lesson. Report one outcome and a short note through `memory_mark_lesson_followed`. Adherence divides followed by followed plus missed. Unrelated and unassessed appearances do not affect that rate.

**Duplicates** shows similar active records from the same entity and kind. The index compares each new vector against up to 300 neighbors by recent ID. Compare both values before choosing which one to keep. Dismiss keeps both. Archiving preserves revision history. Restore a record in the library or undo the latest choice in the panel. **Archive preview** spans all entities and shows up to 100 eligible activity or failure records.

For optional image search, install CLIP and turn on image indexing. **Attach image** crops a local file to a 224 × 224 RGB grid in the browser. The grid goes to the MCP host. SQLite stores only the vector and its record revision. Search uses the selected entity.

### Models & indexes

When the MCP host starts with missing local models, **Set up memory** opens on the dashboard. The three steps track model files, memory vectors and the tool catalog. One file set can serve both memory and tool search. Optional models stay in the catalog until you enable their features.

1. Choose **Download** for each required profile, one at a time. Downloads start only on request. For an offline host, expand **Offline import instructions**, copy the indicated revision to the host and select **Import**.
2. Follow the file name, bytes, elapsed time and average speed. Remaining time and the estimated finish in local time appear once enough bytes have arrived. They cover the transfer only. The host checks file sizes and SHA-256 before activation. **Cancel transfer** stops the transfer. **Retry download** starts it again.
3. Wait for the memory and tool counters to finish. During startup the client receives a retry time. A declined call has not run and must be submitted again. **Close** dismisses the dialog in this tab for this host session. Return to **Models & indexes** to continue. If manual intervention is needed, **Allow calls without waiting** lets this server session proceed with potentially limited search.

![Model installation on a sample host with transfer rate, remaining time and estimated finish](/screenshots/memory-model-setup.jpg)

The page keeps the last transfer for each profile until the host restarts or the model is removed. Completed transfers show their duration and finish time. Filter local models by availability. The storage bar uses the color of each profile to show its share of the configured model quota.

Install **BGE-M3** and **MS MARCO · Reranker** for the default configuration, then choose **Test & warm**. Memory and tool search share BGE-M3. Hybrid memory search considers up to 100 vector candidates and reranks the top 16 when the first two scores are close and the query and shortlisted texts use Latin script. This keeps the English reranker from overriding Persian matches. In **Settings**, use **Reset** to restore individual defaults. For a smaller footprint, select `mini` for both profiles and turn off **Rerank**.

Local inference runs on CPU in a Bun worker. The disk and process figures describe the host, including other MCP activity. Changing the memory profile queues a new generation. **Serving** identifies the index currently in use. The previous generation remains available for rollback. Tool search has a separate cache and rebuild action.

Pause, resume or cancel an index build. Failed batches back off and stop after four attempts. Use **Retry** after fixing the provider or files. Rebuild if a cancelled profile should run again. Releasing a worker frees its model until the next request. Removing files requires confirmation and leaves the knowledge database intact. If the requested profile is unavailable, inspect **Recall** for the actual retrieval path. Progress messages carry an invalidation signal only.

#### Check versions and manage files

Use **Check for updates** on one card or **Check all for updates** for the six local profiles. The host requests public repository metadata from [Hugging Face](https://huggingface.co/docs/hub/api) only when you ask. Disabling manual downloads also disables these checks. Results last until the host restarts.

- **Installed** shows the local revision. **Pinned** shows the revision the project would install when no complete copy is present. Expand **Checked** to see full commit IDs and the upstream modification date.
- **Latest** shows the repository head. **New revision** means that commit differs from the project pin. The change may affect documentation alone. The server requires a reviewed manifest with matching file hashes before using a new revision. A failed check leaves the latest version unknown.
- **Re-download** fetches the same pinned revision into temporary storage. Allow enough free space for the second copy. The host checks file lengths and SHA-256 before switching. Cancelling or receiving a corrupt file keeps the previous copy in place.
- **Remove** shows the repository and revision for confirmation. **Remove files** deletes only that revision, including an incomplete installation. Stored memories and other revisions remain. If the model is busy, wait for the batch or cancel the transfer first. Reinstall a required model to restore its features.

See [engine settings and offline installation](/docs/guides/configuration#memory-engine) for model IDs, permissions and migration steps.

![Memory and catalog coverage, pending jobs and local model controls using sample data](/screenshots/memory-models.jpg)

[View model controls on mobile](/screenshots/memory-models-mobile.jpg)

### Local ranking check

Run `bun run test:vectors` for the offline regression suite. It uses temporary databases, a private catalog cache and controlled provider responses. It covers the full searchable catalog by exact identifier, restricted modules, read intent, cache corruption, malformed responses, stale leases, promotion and rollback, scope changes during inference and recovery through text search. A 513-row fixture compares the top seven matches with an independent ordering across two SQLite page boundaries.

Install the profile you want to measure in **Models & indexes**. Run the corresponding command from the repository root. The script uses synthetic tasks and does not connect to a router.

```bash
bun --no-env-file scripts/check-embeddings.ts mini
bun --no-env-file scripts/check-embeddings.ts mpnet
bun --no-env-file scripts/check-embeddings.ts bge
```

The benchmark uses 200 read requests per model. The original fixture (`scripts/embedding-queries.json`) expresses 40 tasks in Persian, English and mixed language. Two further sets of 40 English requests cover different tools (`scripts/embedding-english.json` and `scripts/embedding-english-validation.json`). The English and original totals share 40 requests.

Each request has one expected tool. Top 1 counts first choices, and Recall@5 counts requests where the expected tool appeared anywhere in the five suggestions. The following comparisons use the same 1,316 searchable names and the `find_tools` gateway before (`c7aff7e1`) and after the vocabulary and ranking changes.

| Profile             | English Top 1 / 120 | English Recall@5 / 120 | Original Recall@5 / 120 | Write suggestions / 1,000 |
| ------------------- | ------------------: | ---------------------: | ----------------------: | ------------------------: |
| Multilingual MiniLM |            86 → 110 |              112 → 120 |               100 → 120 |                    25 → 0 |
| Multilingual MPNet  |            81 → 111 |              114 → 120 |                98 → 120 |                    21 → 0 |
| BGE-M3              |            85 → 111 |              113 → 120 |               105 → 120 |                    29 → 0 |

All five groups reached 40/40 at the five-result cutoff. First-choice counts show where a second look still helps.

| Profile             | Persian | English | Mixed | English extended | English validation |
| ------------------- | ------: | ------: | ----: | ---------------: | -----------------: |
| Multilingual MiniLM |      31 |      40 |    35 |               35 |                 35 |
| Multilingual MPNet  |      33 |      40 |    35 |               35 |                 36 |
| BGE-M3              |      34 |      40 |    36 |               35 |                 36 |

Mixed-language first choices fell from 37, 38 and 37 respectively. The validation group already scored 40/40 at five results on the baseline. Its first-choice counts rose from 32, 33 and 33. These synthetic requests informed development, including a read-intent fix for questions beginning with “On which”. They do not predict accuracy on arbitrary production requests.

MiniLM rebuilt its catalog from scratch. MPNet and BGE-M3 used existing catalog vectors after verification of the ordered input fingerprint, dimensions, vector norms and fresh samples. All three profiles embedded the actual queries locally. The commands above build a fresh isolated catalog and check a reload against the initial ranking.

The check requires Recall@5 above 95% in **each** group for the three multilingual models, plus at least 32 first choices per English group. It rejects duplicate or missing results, write suggestions and silent fallback. It also checks the underlying hybrid ranking before gateway filtering. MRR@60 averages reciprocal ranks, with zero for a miss. On the original 120 requests it rose from 0.654 to 0.900 for MiniLM, 0.688 to 0.917 for MPNet and 0.711 to 0.923 for BGE-M3.

#### Historical ranking and memory use

The earlier benchmark on an Apple M4 Pro with Bun 1.4.5 measured ranking before the gateway's read-intent filter. Each language had 40 requests. The release row used 1,309 tools. Peak RSS came from separate cold inference runs.

| Ranking method      | Persian | English | Mixed | Recall@5 | MRR@60 | Peak RSS |
| ------------------- | ------: | ------: | ----: | -------: | -----: | -------: |
| Lexical             |       0 |      30 |    39 |    57.5% |  0.494 |        — |
| Release 6.42.0      |       0 |      36 |    38 |    61.7% |  0.506 |        — |
| Multilingual MiniLM |      20 |      36 |    40 |    80.0% |  0.654 |  0.99 GB |
| Multilingual MPNet  |      18 |      38 |    40 |    80.0% |  0.688 |  1.61 GB |
| BGE-M3              |      24 |      36 |    40 |    83.3% |  0.711 |  2.50 GB |

#### Cross-language memory check

Run the following command with `mini`, `mpnet` or `bge` installed. The check disables downloads and uses an isolated SQLite database.

```bash
bun --no-env-file scripts/check-memory-embeddings.ts bge
```

The check indexes eight English facts alongside exact Persian matches on a second device. After reopening the database it queries only the first device in Persian. Text-only search must return no matches, and hybrid search must rank the expected English fact first for all eight queries. The check also archives a fact and verifies its removal from results. When the local reranker is installed, two distinct fan records exercise the reranker with multiple eligible candidates. For BGE-M3 the check also tests automatic reranking on a close English query and verifies two Persian queries retain the correct first match without the English reranker. The output reports whether the reranker check ran.

#### Local memory search latency

The same host ran this historical SQLite benchmark with one relevant MiniLM vector and zero-filled 384-dimensional distractors. Current indexing rejects zero vectors, so these numbers predate the integrity checks. Cold runs released the worker before each query. Warm runs kept it loaded. The figures illustrate scan cost on synthetic data. Real records, concurrent writes and model choices can change these times.

| Records | Cold p50 / p95 (5 runs) | Warm p50 / p95 (21 runs) |
| ------: | ----------------------: | -----------------------: |
|   1,000 |            518 / 599 ms |               11 / 12 ms |
|  10,000 |            513 / 534 ms |               28 / 30 ms |
| 100,000 |            688 / 827 ms |             271 / 373 ms |

With only five cold runs, the reported cold p95 is the slowest sample.

### Shared memory

Inspect an entity's scope or create a dedicated policy entity:

| Scope  | Included for                                  |
| ------ | --------------------------------------------- |
| Device | That entity only                              |
| Group  | Up to 100 explicitly selected device entities |
| Shared | Every device's recall                         |

Sharing applies to **all current and future memories of the entity** and requires confirmation when broadened. Keep router-specific addresses/settings in device entities. Device recall combines shared, explicit groups and device knowledge; conflicting stable keys are surfaced rather than silently overridden.

This is local relevance sharing, not cloud synchronization, tenant isolation or a permission system.

### Activity and settings

**Activity** lists the latest 50 knowledge changes. **Settings → Manage storage** controls access and the database path. Disabling preserves data. Changing the path opens a different database; it does not move existing knowledge. Reconnect MCP clients after changing enablement so their instructions refresh.

## Screen preview

![Knowledge library with sample entities, memory status and connections](/screenshots/memory.jpg)

All Memory previews use synthetic workspace data.
