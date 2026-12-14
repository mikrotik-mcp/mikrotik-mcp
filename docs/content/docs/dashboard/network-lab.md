---
title: "Network Lab"
description: "Analyze tunnel performance, replay incidents and review routing decisions with recorded or supplied evidence."
---

Open **Diagnostics → Network Lab** (`#network-lab`). Start with a question, then choose an analysis using the search menu at the top. On narrow screens the menu replaces the category tabs.

![Tunnel throughput and the first sustained drop in a synthetic example](/screenshots/network-lab.jpg)

## Start with evidence

Every analysis opens with **Example data**. Choose a saved source where available or use **Edit inputs** to inspect the JSON structure. **Save inputs** downloads the current evidence. **Open JSON** reads a local file up to 500 KB. Click **Analyze** to validate it. Switching views clears the working copy. A rejected input leaves the previous report on screen with its source label.

**Export** downloads the report. Reports and input files can contain private information, including addresses, memory text and router names. Redact them before sharing. Each footer identifies the [matching read-only MCP tool](/docs/reference/network-lab). Times in inputs are UTC epoch milliseconds unless the field specifies a different unit.

## Performance

| Analysis            | What to look for                                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tunnel intelligence | Choose **Load bandwidth runs** to inspect up to 12 successful runs with timed samples. Compare the first-quarter mean in Mbps with the second-half median in MB/s. Onset marks two consecutive samples below 80% of the starting rate. Switch directions to check upload. |
| VPN experience      | Load browser measurements from [Client Check](/docs/dashboard/client-checks). Compare the same client over Wi-Fi and VPN at idle and under load. Add observed DNS and reconnect evidence separately.                                                                      |
| Service experience  | Load recent checks from up to ten service contracts to compare response time and failures by target. An unknown result leaves availability uncertain.                                                                                                                     |
| Network experiments | Compare repeated measurements using median, median absolute deviation and paired gain. Enter equivalent conditions and verified exits before drawing conclusions.                                                                                                         |

### Run a paired experiment

1. Save two tests in [Tunnel Bandwidth](/docs/dashboard/bandwidth) with the same traffic direction. Keep protocol, duration, connection count and caps equal when comparing routes.
2. In **Network experiments**, choose **Load saved jobs**, then select a baseline, a variant and 2, 4 or 6 rounds. Check the source interface and destination for both jobs.
3. **Review tests** shows the actual traffic limits. Confirm only when the bandwidth and CPU impact is acceptable. Four rounds run eight tests in the order A B B A A B B A.
4. Use **Stop** or leave the analysis to cancel future dispatch. A test already started can finish. A changed job or incomplete result stops the sequence. Review saved runs before retrying.
5. For bidirectional jobs, compare **Upload results** and **Download results** separately. These are whole-run averages. Use Tunnel intelligence to inspect changes within a run.

The paired runner uses saved jobs as configured. It never changes MTU or routes. Use supplied measurements to compare other scenarios.

## History

| Analysis             | What to look for                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network time machine | Compare two positions in [Flight Recorder](/docs/dashboard/flight-recorder) with intervening events. Position 1 is the oldest sample and end 0 selects the latest. This compares telemetry, without reconstructing past configuration. |
| Network replay       | Seek through interface states and rates calculated from counter deltas. Missing readings and counter resets leave gaps. Anonymization hides link labels in the report. Original input files retain them.                               |

## Operations

| Analysis               | What to look for                                                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI operations center   | Refresh active work in this server process and up to 250 recent dashboard events. Inspect approval waits and overlapping writes. Historical calls use the transport label when client identity is unavailable. |
| Resource budget        | Load saved jobs and enter planning limits. The starting 100 Mbps limit is an editable scenario. CPU estimates are advisory. See the [host reservation setting](/docs/dashboard/bandwidth) for enforcement.     |
| Adaptive sampling      | Preview how incidents affect sampling frequency. Enable collection separately in Flight Recorder.                                                                                                              |
| Smart alerts           | Group firing alerts by target and time window. The report retains severity and counts. Delivery settings stay unchanged.                                                                                       |
| Script doctor          | Paste a redacted script to check selected structural and permission issues. Static checks cannot establish runtime behavior.                                                                                   |
| Network cost analytics | Load interface counters and supply your quota, tariff and billing basis. Review gaps before extrapolating. Counting both a tunnel and its uplink can double count traffic.                                     |

## Knowledge

| Analysis             | What to look for                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory intelligence  | Review up to 100 active facts for conflicts and outdated evidence. Add observations to test a claim. This review leaves stored facts unchanged.                      |
| Memory decision tree | Follow the latest revision chain or supply a decision and its dependencies. Imported revisions start unverified. A sequence of edits alone cannot explain causality. |
| Tool quality lab     | Review recent errors and durations, or replay JSON fixtures against the supported offline analyzers. Compare expected report titles without executing device calls.  |
| AI playbooks         | Draft a checklist from recent calls. Verify each step, mark its result and save the playbook for reuse. The checklist does not execute commands.                     |

## Routing

| Analysis               | What to look for                                                                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connectivity matrix    | Compare directional results with an expiry window. An untested reverse path stays unknown. A failed bandwidth job alone cannot establish unreachability.                                                                                                                                      |
| Config dependencies    | Click a node to inspect incoming and outgoing references. Check missing objects and cycles in Findings.                                                                                                                                                                                       |
| Change impact          | Select the changed object or enter multiple names in JSON. Review downstream dependencies, backup status, rollback readiness and health checks.                                                                                                                                               |
| Internet identity      | Enter a public address observed by the client and the country reported by the site. Compare IPv4 and IPv6 with IP Intelligence and optional DNS observations. Site classification requires client evidence. The view leaves account and region settings unchanged.                            |
| Digital twin           | Load saved routing policies or describe weighted paths by family, service and client. Toggle simulated outages. This model covers the declared graph and does not boot a RouterOS instance.                                                                                                   |
| Smart traffic director | Rank paths for browsing, streaming, calls, gaming, upload or download. Saved HTTPS probes support browsing comparisons. Other workloads need matching measurements. The optional switch in [Service Routing](/docs/dashboard/service-routing) uses separate authorization and HTTPS evidence. |

**Open redacted export** in Config dependencies or Change impact reads a local RouterOS text excerpt. It projects supported active interfaces, WireGuard peers, lists, routing tables, routes and rules into a graph. Numeric next hops, implicit interfaces, inactive records and dynamic references need manual review. Keep excerpts under 500 KB, with up to 200 objects and 64 references per object. Verify the changed object after import. A clean graph alone cannot authorize a change.
