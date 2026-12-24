# Network automation

## Rewind

Open Flight Recorder, enable recording and optionally select inventory. Every successful management sample adds four reads (ARP, leases, IPv4 routes and Wi-Fi registration). Up to 64 rows per table are retained per sample. IPs, MACs and gateways can appear in the local database and incident exports. Turning inventory off stops new reads. Previous evidence ages out under recorder retention.

Drag the rewind cursor or search for a MAC. The first frame is a baseline. “Unseen” can mean a gap, truncation or changed row. The slider follows samples, not elapsed time. Check timestamps for skipped intervals. Use `find_network_changes` with Unix milliseconds for the rolling window. Equal bounds select the last completed observation at or before that time. A null baseline means no earlier sample is available.
