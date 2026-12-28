---
title: "Network Lab"
description: "Analyze tunnel performance, replay incidents and review routing decisions with recorded or supplied evidence."
---

Open **Diagnostics → Network Lab** (`#network-lab`). Start with a question, then choose an analysis using the search menu at the top. On narrow screens the menu replaces the category tabs.

![Tunnel throughput and the first sustained drop in a synthetic example](/screenshots/network-lab.jpg)

## Start with evidence

Every view starts with actual dashboard records or authorized RouterOS reads. Select a router once to keep it selected across views. Alerts, bandwidth limits, experiment history and connectivity use fleet data. Other views use the selected router. Switching targets cancels the previous view’s requests and clears its report. **View example** is an explicit opt-in. The screenshot above uses synthetic evidence for privacy.

The badge identifies the source and load time. Check observation times in the report or input file before comparing runs. If a read fails, the page displays the problem and offers a retry. **Edit inputs** accepts JSON up to 500 KB. **Save inputs** saves the current evidence and **Export** downloads the report. Redact addresses, device names, user labels and memory text before sharing either file.

### Collect from MCP

Use [read_network_lab_evidence](/docs/reference/network-lab#read_network_lab_evidence) with a configured device and one channel. The collector checks device access, each underlying read permission and Safe Mode. It cannot run arbitrary commands. The separate analysis tools still accept supplied evidence for reproducible offline use.

| Channel     | Data returned                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| `frame`     | Host timestamp, resources and interface counters. Compare two or more frames on the same device to calculate rates. |
| `inventory` | Bounded configuration graph for dependency and impact analysis. Review the omitted section or record count.         |
| `defaults`  | Configured IPv4 and IPv6 default gateways, route distance and active flags.                                         |
| `peers`     | Matched links with reciprocal IPv4 assignments on accessible managed routers. This read sends no pings.             |
| `vpn`       | WireGuard peer counters and handshake age, plus active OpenVPN session uptime.                                      |
| `identity`  | Assigned public addresses and IP Cloud results with available local MMDB fields.                                    |
| `scripts`   | Selected static checks on stored scripts. Only names, line counts and issue categories return to the client.        |

Opening the live views does not alter routing, start a bandwidth test, execute a stored script or enable background recording. Client checks, traffic tests, packet probes, service configuration and other changes have separate controls.

## Performance

| Analysis            | What to look for                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tunnel intelligence | Use timed results from the selected source within the last hour, or collect six passive samples and inspect up to 12 running tunnels. RX enters the router and TX leaves it. Passive traffic reflects demand. A quiet tunnel can still have spare capacity. Start uses the first quarter and sustained speed uses the median of the second half. |
| VPN experience      | Compare [Client Check](/docs/dashboard/client-checks) results with live WireGuard and OpenVPN metadata. Session numbers are local to the snapshot. Idle peers and unobserved client latency stay separate. No link between a peer and a browser identity is assumed.                                                                             |
| Service experience  | Use service contract history or, when empty, the dashboard’s management probe history. Management latency includes SSH overhead and cannot establish site performance for a user.                                                                                                                                                                |
| Network experiments | The initial chart groups saved results by job configuration and direction. Historical runs are unpaired. A gain is only meaningful after running a controlled experiment.                                                                                                                                                                        |

### Run a paired experiment

1. Save two tests in [Tunnel Bandwidth](/docs/dashboard/bandwidth) with the same traffic direction. Keep protocol, duration, connection count and caps equal when comparing routes.
2. In **Network experiments**, choose **Load saved jobs**, then select a baseline, a variant and 2, 4 or 6 rounds. Check the source interface and destination for both jobs.
3. **Review tests** shows the actual traffic limits. Confirm only when the bandwidth and CPU impact is acceptable. Four rounds run eight tests in the order A B B A A B B A.
4. Use **Stop** or leave the analysis to cancel future dispatch. A test already started can finish. A changed job or incomplete result stops the sequence. Review saved runs before retrying.
5. For bidirectional jobs, compare **Upload results** and **Download results** separately. These are whole-run averages. Use Tunnel intelligence to inspect changes within a run.

The paired runner uses saved jobs as configured. It never changes MTU or routes. Use supplied measurements to compare other scenarios.

## History

| Analysis             | What to look for                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network time machine | Compare positions in [Flight Recorder](/docs/dashboard/flight-recorder). Without enough history, the view takes two fresh samples. End 0 selects the latest position. No recorded events means there may be no intervening changes to display. |
| Network replay       | Seek through recorded states or a four-sample live snapshot. Rates use timestamped counter deltas. Missing readings and resets leave gaps. Anonymization hides link names in reports. Input files retain them.                                 |

## Operations

| Analysis               | What to look for                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI operations center   | Review active calls and the latest 250 entries for the selected router. Metadata excludes command arguments and response bodies. Historical rows use the recorded transport label.                                                                |
| Resource budget        | Inspect running reservations, saved jobs, configured limits and recent CPU readings. Missing host limits stay unset. Incremental CPU cost must be supplied for a forecast. See [Tunnel Bandwidth](/docs/dashboard/bandwidth) for enforcement.     |
| Adaptive sampling      | Preview cadence using the configured interval, saved samples and a fresh read. When the recorder is empty two live readings establish the current state. Enable automatic sampling separately.                                                    |
| Smart alerts           | Review firing rules alongside management failures and CPU, memory or disk pressure from checks younger than three minutes. The report never changes alert delivery.                                                                               |
| Script doctor          | Review up to 250 scripts on the server. Individual sources over 32 KB or unavailable sources are marked separately. The view omits source text, literals and variable names. Manual redacted script review remains available through Edit inputs. |
| Network cost analytics | Use recorder counters or three live readings. A short-window projection reflects the current rate only. Supply actual tariffs and allowances to estimate costs. Avoid double counting a tunnel and its uplink.                                    |

## Knowledge

| Analysis             | What to look for                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory intelligence  | Review up to 100 active facts for the selected device. Add observations for direct text comparisons. Stored facts remain unchanged.                                       |
| Memory decision tree | Read the latest device fact together with its available revisions. A fact with no previous revision appears on its own. Imported claims remain unverified.                |
| Tool quality lab     | Inspect recent tool calls on the selected router. Check other inputs using the offline fixture allowlist without sending a router command.                                |
| AI playbooks         | Draft a checklist from up to 20 successful calls on one router. A historical success cannot authorize a new action. Mark outcomes and review rollback steps before reuse. |

### What did the agent know when it decided?

Open **Memory decision tree → Edit inputs** or pass the same JSON to [`explain_memory_decision`](/docs/reference/network-lab#explain_memory_decision). Put the decision you want to inspect first. Its verdict appears in the report title. This analysis uses only the supplied records and never switches routes.

Use UTC epoch milliseconds for both timestamps. Set `at` to the time of the decision or the time a check finished. Set `availableAt` to the first instant the agent could use that result. Capture this on delivery, even if a queue or a retry delays it. Use the same clock for both. The tool rejects an earlier `availableAt` and unknown fields on a record.

When `availableAt` is omitted, the report assumes immediate availability at `at` for compatibility. If delivery time is unknown and matters to the decision, mark the evidence `unverified`. Imported router revisions start unverified because a revision timestamp alone cannot establish what an agent saw.

In this example the return path check succeeds at 11:59:59 UTC. The agent chooses the backup VPN at noon and receives the result at 12:00:01.

```json
{
  "reasoning": [
    {
      "name": "use_backup",
      "kind": "Decision",
      "requires": ["return_path"],
      "summary": "Switch to the backup VPN",
      "state": "supported",
      "at": 1767268800000
    },
    {
      "name": "return_path",
      "kind": "Check",
      "requires": [],
      "summary": "Branch can reach HQ",
      "state": "supported",
      "at": 1767268799000,
      "availableAt": 1767268801000
    }
  ]
}
```

The report shows **use_backup · Review**. The check itself stays **Supported**. Its **Recorded** and **Available** columns show the two instants in UTC. The decision lists `return_path` under **Check** and **Received after decision**. Replaying the same input later preserves that verdict.

Each row evaluates all direct and indirect prerequisites against its own `at`. A result available exactly at that instant qualifies. A later decision can use the same result once it arrives. The following cases assume a supported decision with one prerequisite.

| Prerequisite                             | Decision  | Where to look           |
| ---------------------------------------- | --------- | ----------------------- |
| Supported and available by noon          | Supported | No blocker              |
| Disputed or unverified by noon           | Review    | Check                   |
| Check finished after noon                | Review    | Checked after decision  |
| Check finished by noon but arrived later | Review    | Received after decision |

Missing references still yield **Incomplete** and circular dependencies yield **Cycle**. A **Review** verdict means the evidence available at the time was insufficient to justify the decision. The route itself may have worked.

### Did the decision miss a newer check?

Give each check a unique `name`. Set the optional `subjectId` to the same value only for repeated checks of the same property in the same scope. For example, use separate IDs for a VPN's return path and its MTU. The tool does not infer a match from similar names or summaries.

In this example, the agent receives a disputed result five seconds before noon. The decision cites only the earlier success.

```json
{
  "reasoning": [
    {
      "name": "use_backup",
      "kind": "Decision",
      "requires": ["first"],
      "summary": "Switch to the backup VPN",
      "state": "supported",
      "at": 1767268800000
    },
    {
      "name": "first",
      "kind": "Check",
      "subjectId": "branch-a/hq/vpn/return-path",
      "requires": [],
      "summary": "The return path works",
      "state": "supported",
      "at": 1767268740000,
      "availableAt": 1767268741000
    },
    {
      "name": "recheck",
      "kind": "Check",
      "subjectId": "branch-a/hq/vpn/return-path",
      "requires": [],
      "summary": "The second test disputes the return path",
      "state": "disputed",
      "at": 1767268790000,
      "availableAt": 1767268795000
    }
  ]
}
```

The verdict stays **Supported** and **Check** stays empty. **Newer unlinked checks** shows `recheck`, its state and both timestamps. For each `Decision`, this column compares each subject with its latest directly or indirectly cited check. Only results completed strictly later and available by the decision time qualify. The column is absent when no checks have a `subjectId`.

Change `requires` to `["first", "recheck"]` and the verdict becomes **Review**. To test late delivery instead, keep the original references and set the second result's `availableAt` to `1767268801000`. It arrived after noon, so the warning disappears.

## Routing

| Analysis               | What to look for                                                                                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connectivity matrix    | The MCP host row shows management checks. Directed router pairs use saved tests. Old results expire, and untested reverse paths remain unknown.                                                                                                                                                        |
| Config dependencies    | Read a bounded inventory of interfaces, lists, routing tables, default routes, policy rules and mangle rules. Follow arrows and inspect missing or cyclic references. Address-list contents and implicit routes need separate review.                                                                  |
| Change impact          | Start at a referenced object in the current inventory, then choose a proposed change. Post-change management and client checks remain unknown until verified.                                                                                                                                          |
| Internet identity      | Compare router addresses and local MMDB estimates against an optional client observation. NL is the initial comparison target. Site classification and forwarded traffic can differ from router addresses. No region is changed.                                                                       |
| Digital twin           | Start from saved service policies or actual IPv4 and IPv6 default routes. Active flags describe routing state only. The outage toggles simulate loss without altering any router. Weight and failover results are estimates.                                                                           |
| Smart traffic director | Read saved service probes or match managed point-to-point links. If there are no matched peers, display available default gateways without scores. Additional workloads require the relevant measurements. See [Service Routing](/docs/dashboard/service-routing) for separately authorized switching. |

**Open redacted export** in Config dependencies or Change impact reads a local RouterOS text excerpt. It projects supported active interfaces, WireGuard peers, lists, routing tables, routes and rules into a graph. Numeric next hops, implicit interfaces, inactive records and dynamic references need manual review. Keep excerpts under 500 KB, with up to 200 objects and 64 references per object. Verify the changed object after import. A clean graph alone cannot authorize a change.

### Measure matched links

**Ping matched links ×3** sends three single ICMP requests per matched link, up to four links. Only reciprocal point-to-point IPv4 assignments on accessible managed tunnel interfaces qualify. The destination comes from the managed inventory. No arbitrary target is accepted. A result needs three successful samples before it can earn a latency preference. Measurements describe the router-to-peer path and say nothing about service throughput or the client’s public address.
