import { z } from "zod";
import { defineLab, bars, label, instant, groups } from "./model";
const alert = z.object({ target: label, at: instant, rule: label, severity: label });
export const alerts = defineLab({
  id: "group_network_alerts",
  title: "Smart alerts",
  group: "Operations",
  description:
    "Collapse repeated alerts per target into fixed incident windows. Keep rule counts, highest severity and timestamps.",
  schema: z.object({
    windowSeconds: z.number().int().min(1).max(86400).default(300),
    alerts: z.array(alert).max(2000),
  }),
  example: {
    windowSeconds: 300,
    alerts: Array.from({ length: 24 }, (_, i) => ({
      target: i % 3 === 0 ? "Edge" : "Gateway",
      rule: ["Tunnel down", "Loss", "Loss", "Latency"][i % 4],
      severity: i % 4 ? "warning" : "critical",
      at: 1720000000000 + 38000 * i,
    })),
  },
  analyze({ alerts, windowSeconds }) {
    const incidents: z.infer<typeof alert>[][] = [];
    for (const [, events] of groups(alerts, (e) => e.target)) {
      let current: typeof events = [];
      for (const e of events.sort((a, b) => a.at - b.at)) {
        if (!current.length || e.at - current[0].at >= windowSeconds * 1000) {
          current = [];
          incidents.push(current);
        }
        current.push(e);
      }
    }
    const rank = (s: string) =>
      ["info", "low", "medium", "warn", "warning", "error", "high", "critical"].indexOf(
        s.toLowerCase(),
      );
    const rows = incidents
      .sort((a, b) => b[0].at - a[0].at)
      .map((bucket) => {
        const rules = groups(bucket, (e) => e.rule);
        const top = bucket.reduce((a, b) => (rank(b.severity) > rank(a.severity) ? b : a));
        return [
          top.target,
          new Date(bucket[0].at).toISOString(),
          top.severity,
          bucket.length,
          bucket.length - rules.length,
          rules.map(([k, a]) => `${k} × ${a.length}`).join(" · "),
        ];
      });
    return {
      title: `${incidents.length} incidents from ${alerts.length} alerts`,
      note: "Repeated rules collapse in this view. The original notifications and their delivery settings remain intact.",
      columns: ["Target", "First seen", "Severity", "Count", "Repeats", "Signals"],
      rows,
      chart: bars(
        incidents.map((i) => `${i[0].target} · ${new Date(i[0].at).toISOString().slice(11, 19)}`),
        incidents.map((i) => i.length),
        "alerts",
        "Volume",
      ),
    };
  },
});
