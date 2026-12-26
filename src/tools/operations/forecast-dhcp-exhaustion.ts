import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { table, report, label, parts } from "./read";
import type { Row } from "./read";
import { parseIp } from "../../sim/ip";
import { at } from "./timeline";

const input = z.object({
  pool: label,
  reserved_ips: z.array(z.ipv4()).max(2048).default([]),
  reserve_percent: z.number().min(0).max(100).default(10),
  forecast_hours: z.number().positive().max(8760).default(24),
  baseline: z
    .object({ at, used: z.number().int().nonnegative(), capacity: z.number().int().positive() })
    .optional(),
});
export const forecastDhcpExhaustion = defineTool({
  name: "forecast_dhcp_exhaustion",
  title: "Forecast DHCP pool exhaustion",
  description:
    "Read numeric IPv4 ranges and unique pool usage over at most eight linked pools. Include known static reservations in reserved_ips. Forecast linearly only with a prior same-capacity sample. Unknown or overflowing inventory stops analysis.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    let current: string | undefined = a.pool;
    const chain: string[] = [],
      ranges: [number, number][] = [],
      taken = new Set<string>(a.reserved_ips);
    while (current && current !== "none") {
      if (chain.includes(current) || chain.length >= 8)
        return "Error: Cyclic or excessive pool chain.";
      chain.push(current);
      const pools: Row[] | null = await table(ctx, "/ip pool", "name,ranges,next-pool", {
        name: current,
      });
      const used = await table(ctx, "/ip pool used", "address,pool", { pool: current }, 4096);
      if (!pools || pools.length !== 1 || !pools[0]?.ranges || !used)
        return "Error: Pool or allocation evidence unavailable.";
      for (const s of parts(pools[0].ranges)) {
        const [lo, hi] = s.split("-"),
          start = parseIp(lo!),
          end = parseIp(hi ?? lo!);
        if (start === null || end === null || start > end) return "Error: Unsupported pool range.";
        ranges.push([start, end]);
      }
      for (const r of used) {
        if (!r.address) return "Error: Missing allocation address.";
        taken.add(r.address);
      }
      current = pools[0]["next-pool"];
    }
    let capacity = 0,
      last = -1;
    for (const [lo, hi] of ranges.sort((x, y) => x[0] - y[0])) {
      capacity += Math.max(0, hi - Math.max(lo, last + 1) + 1);
      last = Math.max(last, hi);
    }
    const used = [...taken].filter((addr) => {
      const n = parseIp(addr);
      return n !== null && ranges.some(([lo, hi]) => lo <= n && n <= hi);
    }).length;
    const now = Date.now(),
      base = a.baseline;
    const rate =
      base && base.capacity === capacity && base.at < now
        ? ((used - base.used) * 3600000) / (now - base.at)
        : null;
    const free = capacity - used,
      hours = rate && rate > 0 ? free / rate : null;
    return report(ctx, {
      chain,
      at: now,
      capacity,
      used,
      free,
      below_reserve: free * 100 <= capacity * a.reserve_percent,
      hours_to_full: hours,
      forecast_free:
        rate === null ? null : Math.min(capacity, Math.max(0, free - rate * a.forecast_hours)),
    });
  },
});
