---
title: "Tunnel Bandwidth"
description: "Compare bounded tests from a selected source router."
---

![Tunnel Bandwidth dashboard with synthetic lab data](/screenshots/bandwidth.jpg)

Open **Diagnostics → Tunnel Bandwidth** and review the saved tests. Before running one, check the source, destination, duration and traffic cap. The dashboard accepts up to 100 saved tests. Enabling a schedule requires acknowledging the bandwidth and CPU impact. A test generates real traffic. Schedule it outside busy periods if it could affect users.

Select **Run** to check the saved path without generating test traffic or recording a run. If a tunnel has changed, select **Edit test** and choose the current interface and both IPv4 addresses. **Path changed** means the last recorded run used a different path. Its results stay in history. After you confirm, the server checks the path again before sending traffic. Scheduled runs also check the path before sending traffic.

Compare runs with the same protocol, duration and limits. TX leaves the source router and RX arrives at it. Gaps in the chart can mean failed or interrupted runs. Check the run status before treating a gap as zero throughput.

## Timed measurements and reservations

Open [Network Lab](/docs/dashboard/network-lab) to analyze timed progress and run paired experiments. A saved test lasts 5–60 seconds. Successful reports with elapsed times and current rates retain up to 240 time windows. Dense reports are averaged within each window. If the transport returns only an average, there is no within-run chart.

Set `MIKROTIK_BANDWIDTH_BUDGET_MBPS` to a positive number on the MCP host to limit simultaneous reservations in the bandwidth store. Each run reserves its configured local TX and remote TX rates for the directions in use. An invalid configured value blocks new reservations. Leaving the variable unset preserves the existing concurrency and router limits. This reservation check does not shape unrelated traffic.
