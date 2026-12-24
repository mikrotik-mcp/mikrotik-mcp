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
