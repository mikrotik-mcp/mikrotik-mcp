---
title: "Tunnel Bandwidth"
description: "Compare bounded tests from a selected source router."
---

![Tunnel Bandwidth dashboard with synthetic lab data](/screenshots/bandwidth.jpg)

Open **Diagnostics → Tunnel Bandwidth** and review the saved tests. Before running one, check the source, destination, duration and traffic cap. The dashboard accepts up to 100 saved tests. Enabling a schedule requires acknowledging the bandwidth and CPU impact. A test generates real traffic. Schedule it outside busy periods if it could affect users.

Compare runs with the same protocol, duration and limits. TX leaves the source router and RX arrives at it. Gaps in the chart can mean failed or interrupted runs. Check the run status before treating a gap as zero throughput.
