import { z } from "zod";
import { defineLab, bars, label, instant, amount, count, round, median, groups } from "./model";
const check = z.object({
  user: label,
  at: instant,
  family: z.enum(["IPv4", "IPv6", "unknown"]),
  exit: label.optional(),
  path: label,
  idle: z.array(amount).max(20),
  loaded: z.array(amount).max(40),
  downloadMbps: amount.optional(),
  uploadMbps: amount.optional(),
  reconnects: count.optional(),
  dns: z.boolean().optional(),
  failures: count,
});
export const vpn = defineLab({
  id: "compare_vpn_experience",
  title: "VPN experience",
  group: "Performance",
  description:
    "Compare browser checks per user and access path. Include Wi-Fi to distinguish local delay from VPN delay.",
  schema: z.object({
    includeOtherPaths: z.boolean().default(false),
    checks: z.array(check).max(600),
  }),
  example: {
    includeOtherPaths: false,
    checks: ["Studio", "Office", "Tablet", "Mobile"].map((user, i) => ({
      user,
      path: "vpn",
      at: 1720000000000 + i * 30000,
      idle: [22 + i * 12, 32 + i * 13, 23 + i * 10],
      loaded: [53 + i * 44, 58 + i * 41],
      family: i % 2 ? ("IPv4" as const) : ("IPv6" as const),
      downloadMbps: 168 - i * 29,
      uploadMbps: 120 - i * 15,
      failures: 0,
    })),
  },
  analyze({ checks, includeOtherPaths }) {
    const data = groups(
      checks.filter((c) => includeOtherPaths || /vpn|wireguard/i.test(c.path)),
      (c) => JSON.stringify([c.user, c.path]),
    ).map(([, g]) => {
      const c = g.sort((a, b) => b.at - a.at)[0];
      const idle = c.idle.length ? median(c.idle) : null;
      const added = idle !== null && c.loaded.length ? round(median(c.loaded) - idle) : null;
      return { c, added, idle, history: g };
    });
    return {
      title: `${data.length} client paths`,
      note: "Latest observation per user and path to the MCP host. Family only describes that request. Unmeasured DNS, reconnects and internet exits stay unknown.",
      columns: [
        "User",
        "Path",
        "Observed",
        "Idle ms",
        "Added ms",
        "Down Mbps",
        "Up Mbps",
        "DNS",
        "Reconnects",
        "Exit",
        "Failures",
        "Last check",
      ],
      rows: data.map(({ c, added, idle }) => [
        c.user,
        c.path,
        c.family,
        idle,
        added,
        c.downloadMbps ?? null,
        c.uploadMbps ?? null,
        c.dns === undefined ? null : c.dns ? "OK" : "Failed",
        c.reconnects ?? null,
        c.exit ?? null,
        c.failures,
        new Date(c.at).toISOString(),
      ]),
      chart: bars(
        data.map((d) => d.c.user),
        data.map((d) => d.added),
        "ms",
        "Added latency",
      ),
      details: data.map((d) => d.history),
    };
  },
});
