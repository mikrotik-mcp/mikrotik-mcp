# Network automation

## Rewind

Open Flight Recorder, enable recording and optionally select inventory. Every successful management sample adds four reads (ARP, leases, IPv4 routes and Wi-Fi registration). Up to 64 rows per table are retained per sample. IPs, MACs and gateways can appear in the local database and incident exports. Turning inventory off stops new reads. Previous evidence ages out under recorder retention.

Drag the rewind cursor or search for a MAC. The first frame is a baseline. “Unseen” can mean a gap, truncation or changed row. The slider follows samples, not elapsed time. Check timestamps for skipped intervals. Use `find_network_changes` with Unix milliseconds for the rolling window. Equal bounds select the last completed observation at or before that time. A null baseline means no earlier sample is available.

## Filter impact

Open Automation Studio and replace the two example exports. Trace both filters to see a representative packet for each changed partition (up to 100). The count refers to partitions, not individual addresses. The dashboard evaluates locally. Use `analyze_change_impact` for custom chain, ports, interfaces and connection state. Only complete static IPv4 filters are modeled. Unknown or partial results cannot establish safety.

## Address space

Use `plan_ip_allocation` or Automation Studio → Address space. Supply one routing domain per run. Occupied CIDRs reserve the entire block. NetBox IP address results reserve only the host portion. Paste the combined results arrays from every page of the NetBox IP endpoint, without credentials. A host count of one requests individual addresses. Larger requests reserve network and broadcast. The first eight candidates and up to 100 overlap witnesses are shown. Matching inventory and NetBox entries also overlap. Differences compare host keys. No reservation is made.

## Expectations

Select a device under Expectations. Each strip evaluates the current draft over up to 80 previous samples. Green means pass, amber means violation and gray means unknown. Replace saved checks updates one device's local expectations. Use `create_network_intent` and `validate_network_intent` for MCP access. Route checks need inventory recording. Tunnel checks use the running flag, which does not establish end-to-end availability.

## Incident score

Use the time slider to regroup retained events or call `correlate_network_events`. Each group starts at its first observed event. Recurrence counts refer to event classes across the rolling window. Use `normalize_router_logs` with sanitized rows only. Capture gaps, clock differences and polling can obscure the sequence.

## Event workflows

In Automation Studio → Workflows, select a device. Edit each connected node, review the rehearsal, enable the draft and save the complete set before leaving the tab. Saving replaces all workflows on that router. Use Undo before saving to recover deleted drafts. Another operator's save changes the revision. Reload to review it before editing again.

The recorder must be running. A trigger fires on consecutive violations. Unknown observations or gaps over twice the configured interval interrupt the sequence. Every guard must pass on the final sample. Sustained violations may fire again after cooldown. Rehearsal assumes an enabled rule with no earlier cooldown. Live cooldown is keyed by workflow name. Freeze stores an incident with retained history and two minutes of subsequent observations. Journal and failover proposals stay in local events. Only an independently authorized switch route action can change the selected service exit. No messages are sent.

Use `get_flight_recorder` for flows and revision (default 0), `preview_event_workflow` to rehearse one rule and `save_event_workflows` to save. Keep names free of sensitive data.

## Parse output

Choose Interfaces, Routes or DHCP leases to preview a highlighted example command. **Load example** replaces both editors. **Undo load example** restores the previous input and query. The command can be copied but is never run by the parser.

Use the arrows on **Field map** to inspect values from different input records. Select fields to update the JSON query and result columns together. Switch to **JSON** to copy structured rows. The table search only filters the visible table. To filter the exported rows, add a `where` condition to the query.

Paste sanitized RouterOS print output and a JSON query into Parse output. Reuse the query with `parse_routeros_output` or `read_fleet`. For example, `{"select":["name","mtu"],"where":[{"field":"mtu","op":"gt","value":"1450"}]}` projects two columns after filtering. The dashboard parses locally. Remove sensitive fields before sending any text to MCP.

## Fleet waves

In Atlas Fleet, select targets in the desired order. Choose one to four parallel reads. Stop after a failed batch lets the current batch settle and marks remaining targets skipped. Use `read_fleet` with `batchSize: 1` and `stopOnFailure: true` for a serial canary. A successful read can still contain an unhealthy metric. Only a read failure stops subsequent batches. Use the existing Rollout workspace for managed writes.

## Failure lab

Use `analyze_failure_impact` with a directed graph of preferred next hops toward one exit. The first available neighbor wins, even if it has no onward route. Toggle failed nodes to compare paths, loops and stranded sources. Use lowercase node names. You can list both `a → b` and `b → a` to model a forwarding loop. List each direction only once. Results model local next-hop failure only, without reconvergence, NAT or firewall policy.

## CHR regression lab

For CHR and Containerlab wiring, list each physical link once. If your simulation includes both directions between two nodes, remove one of them before exporting the wiring or starting the lab.

Failure lab exports a JSON-formatted YAML file for [Containerlab CHR](https://containerlab.dev/manual/kinds/vr-ros/). Set the tagged image to a trusted local build. The generated wiring starts at ether2. Configure data addressing separately. The topology describes the full graph, including nodes selected for simulated failure. Downloading it never starts containers.

For an isolated single-router test, use Recovery Lab to prepare a snapshot, inspect the supported command subset, confirm execution on the configured runner, poll, compare previous results and destroy the run. The MCP equivalents are `generate_lab_topology`, `export_lab_config`, the existing Recovery Lab operations and `compare_lab_results`. The latter reports a regression only on an explicit pass to fail transition. Unknown is never a pass. Review differing command sets before attributing changes to software versions.

## Optional NetBox connection

Set `MIKROTIK_NETBOX_DEVICE` to one enabled device name, `MIKROTIK_NETBOX_URL` to a trusted HTTPS endpoint ending in `/api/ipam/ip-addresses/` with query parameters restricting the selection to IPv4 and the appropriate routing domain, and `MIKROTIK_NETBOX_AUTH` to the complete read-only Token or Bearer authorization header value. Keep secrets in the server environment. Anyone allowed this tool for that device can read the entire selection. The server follows no redirects and constructs pagination itself. It rejects incomplete pages and selections over 4096 addresses.

Use `compare_netbox_inventory` or select the configured router and replace the NetBox input from the server. This updates the draft only. Check the occupied ranges against your current reservations.

## Reservation review

Address space → Read live DHCP and ARP reads the selected router only on request. Merge adds the observed addresses to the local draft. Review possible conflicts across VRFs and old ARP records. The dashboard flags unbound static reservations last seen at least 180 days ago. Use `find_orphan_reservations` with a different threshold in days. Unknown ages are excluded from the stale list. No leases are released.

## Event triggers

Choose login failures, link interruptions or configuration events with a limit of zero to respond to any newly classified event. The first log poll establishes a baseline. A long polling gap or full 50-row page without overlap yields unknown. Classification is based on RouterOS message wording. Management ms measures a resource read including transport setup from the server. It does not measure internet or DNS latency.

## Moving rules between devices

Expand Workflow JSON, load the selected draft and export it. Paste the JSON on the destination router. Import as new validates the draft and always disables it. Review interface names, thresholds and rehearsal results before enabling and saving. Tabs within Studio preserve drafts during navigation. Changing routers, leaving Studio or refreshing the browser can discard unsaved changes.

The rolling inventory has a 2,000,000-byte budget. Each frozen incident keeps up to 500,000 bytes of inventory, newest samples first. Older inventory rows outside the budget appear as explicit gaps. Interface and resource telemetry retain their normal limits. Multiple freeze actions on one poll share a single incident with separate journal entries.

## Live multi-router regression

Configure the [separate CHR runner](../deployments/chr-lab/README.md). In Failure lab, choose the report owner, review the graph, confirm boot and run. Refresh evidence until cleanup completes. Keep the ID to reopen a report. Use `run_lab_regression` with `graph` and `confirm: true`, `get_lab_regression` with the returned ID, or `stop_lab_regression` with ID and confirmation. A start timeout can leave a running lab. Check its ID before retrying.

The runner uses 2–6 fresh CHRs, at most ten links, private /30s in 198.18.0.0/24 and three ICMP probes per direction. Each expected live direction needs at least one response. Failed nodes lose their data ports while management stays accessible. The exit and ordered next hops belong to the separate path simulation. Link verification does not validate production routes, firewall rules or application availability. This runner uses its mounted disk independently of the Containerlab image field.

## Automatic service switches and rollback

1. Configure an approved HTTPS probe, apply a Service Routing policy for explicit source networks and verify both VRF exits. Enable Flight Recorder.
2. In Workflows choose **switch route**, the active policy and an alternative table. Set trigger, guards and cooldown. Enable and save. This alone grants no permission to change routing.
3. Check exits. Each latest probe must have passed within two minutes. Review the destination, service and client scope, then authorize once. This replaces any periodic failover authorization on the policy. In MCP use `arm_service_routing` with the policy ID, minutes (1–60), confirmation and `workflow` containing the exact saved name, revision and table. Use zero minutes to pause. Editing workflows invalidates the revision.
4. A matching trigger requests a switch after the service cooldown. The server verifies the target again, snapshots configuration, takes Safe Mode and changes only the owned routing mark. It rechecks the selected HTTPS path and router state before committing. A successful event switch consumes the authorization. Expiry stops new switches and leaves the selected exit unchanged.

If verification fails before commit, closing the Safe Mode session requests a revert. Only matching read-back verifies restoration. Ambiguous commit or unverified recovery leaves the policy uncertain. Inspect the router and backup before any further changes. HTTPS probes originate on the router, so also check client traffic.

For manual domain policies without an approved probe, preview and confirm the old exit as a new change. After a confirmed switch on a policy with probes, open Service Routing, review the previous exit, tick the restoration confirmation and choose **Roll back**. MCP clients use `list_service_routing` and `rollback_service_routing` with the policy ID, latest rollback ID and explicit confirmation. Rollback checks for drift and requires a healthy previous VRF. It takes its own snapshot and verifies restoration before commit. A successful rollback pauses automation. A new switch supersedes the previous checkpoint.

### Rehearsing a switch in an isolated lab

Use a separate dashboard configuration and database with only the lab router. The disposable link runner removes its guests after the checks. Use a persistent test CHR for the policy, a second guest as a client and two VRFs with active default routes and return paths to that client. Give each exit a distinct response at the same approved HTTPS address. Import the lab CA on the guests and verify the certificate name. Use an SSH account that can reach the interactive prompt without a password change.

- Check both exits, preview the primary, apply it and record a fresh client response. Capture the route mark and counters.
- Set a workflow threshold that a real sample will cross. Save it, check exits and authorize once. Both the workflow cooldown and the policy cooldown apply. The initial apply also starts the policy cooldown.
- After the event, verify the new mark, the second exit's response and the consumed authorization. A router probe alone cannot verify client forwarding.
- Make the previous exit unhealthy and confirm rollback is blocked. Restore it, review the checkpoint and roll back. Verify the original client response and that automation remains paused.

The isolated link test works on CHR 7.17.2. For HTTPS switching use a RouterOS build with support for `http-max-redirect-count=0` and VRF-aware fetch, tested on CHR 7.25.3. The 7.17.2 fetch parser rejected the redirect limit in this lab. Keep certificate checks and the redirect limit enabled. If a lab status request times out, retry **Refresh evidence** with the same run ID.
