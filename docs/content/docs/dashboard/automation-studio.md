---
title: "Automation Studio"
description: "Rehearse event workflows, test CHR links and authorize a scoped service route change."
---

Open **Diagnostics → Automation Studio** (`#/automation-studio`). Select **Workflows** and a router. Enable [Flight Recorder](/docs/dashboard/flight-recorder) to collect the evidence the editor uses.

![A workflow rehearsed against synthetic CPU samples](/screenshots/automation-studio.jpg)

## Rehearse a rule

1. Choose **New**. Give the workflow a unique name. Use **When violated** to set the expectation and the number of consecutive violations. For example, try a maximum CPU load of 80% for three samples.
2. Select **Only if** to add up to four guards. Each guard must pass on the last sample. Missing observations or gaps longer than twice the sampling interval interrupt the sequence.
3. Select **Then**. Journal records a local event. Freeze preserves an incident. Propose failover records a recommendation. Set the cooldown to limit repeats during a sustained violation.
4. Select **Next trigger** to jump to the next response. Drag the sample slider to inspect each decision and its trigger and guard values. Open **Review decisions** for recent results. The timeline replays saved samples as if the draft were enabled, starting without a previous cooldown. It never changes a router. Check the blocked and unknown samples as well as the triggers.
5. Turn on **Enabled after save** and save the complete set of up to eight workflows. The editor supports undo, redo, duplication and JSON import. Review imported thresholds and destinations before enabling them.

## Authorize one route change

Apply a [Service Routing](/docs/dashboard/service-routing) policy with an approved HTTPS target, explicit client subnets and at least two eligible VRFs. Choose **switch route** in **Then**, select that policy and a different exit, enable the rule and save.

**Check exits** must show fresh passing evidence for every exit. Confirm the router and destination, then choose **Authorize once** for a 30-minute window. This replaces periodic failover on that policy. Saving a different workflow revision invalidates authorization. The service cooldown still applies.

The server snapshots configuration, takes Safe Mode and changes the managed routing mark. It rechecks the destination and configuration before commit. A failed check requests a revert. Inspect Service Routing history for the verified outcome. After a successful switch, use [Roll back](/docs/dashboard/service-routing#restore-the-previous-exit) to restore the previous healthy exit. Expiration alone leaves the selected exit in place.

## Run a failure drill

In **Failure lab**, open **Topology JSON** to set the exit and ordered next hops. Toggle a router in the diagram or use its button below the map. Select a source in the route inspector or path comparison to trace the selected path. **Restore all** clears the simulated outages. The model uses the first available neighbor. The Containerlab download exports wiring only.

For a real link test, configure the [isolated CHR runner](https://github.com/mikrotik-mcp/mikrotik-mcp/tree/master/deployments/chr-lab). Choose a report owner, review the graph, confirm boot and select **Run isolated lab**. Save the run ID. **Refresh evidence** shows successful SSH connections and ICMP replies in each direction before and after the selected data ports go down. **Stop and discard guests** cancels the run. Check for **Guests removed** before starting another run.

The runner uses 2–6 disposable guests and up to ten links. It tests adjacency independently of the simulated forwarding order. A passing result cannot establish application availability or production route convergence.

## Inspect evidence and drafts

- **Expectations** checks draft requirements against up to 80 recent samples. Drag the slider to compare the same point in time across all checks.
- **Incident score** groups recorder events by arrival time. Select a bar to see its events or choose a recurring class to show windows that include it.
- **Address space** compares IPv4 reservations with NetBox, DHCP or ARP evidence. Select a candidate CIDR to highlight its position in the pool and copy it. A cell can represent multiple addresses. Review the range before assigning addresses.
- **Parse output** extracts rows from pasted RouterOS text. Remove credentials before pasting. Select fields to update the highlighted query and switch between the searchable table and JSON.
- **Filter impact** compares two syntax-highlighted RouterOS filter exports and shows representative packets for changed decisions. Review unsupported conditions before relying on the result.
