import { z } from "zod";
import { defineLab, bars, label, instant, amount, percent, median, round, groups } from "./model";
const metric = z.object({
  path: label,
  service: label,
  at: instant,
  health: z.enum(["pass", "fail", "unknown"]),
  rtt: amount.optional(),
  jitter: amount.optional(),
  loss: percent.optional(),
  down: amount.optional(),
  up: amount.optional(),
  loaded: amount.optional(),
  stalls: percent.optional(),
});
export const director = defineLab({
  id: "rank_traffic_paths",
  title: "Smart traffic director",
  group: "Routing",
  description:
    "Rank fresh service observations by workload. Require three consecutive successful observations per candidate. Throughput uses Mbps and delay uses ms.",
  schema: z.object({
    workload: z.enum(["Browsing", "Streaming", "Gaming", "Calls", "Download", "Upload"]),
    asOf: instant,
    windowMinutes: z.number().min(1).max(10080).default(60),
    samples: z.array(metric).max(2000),
  }),
  example: {
    workload: "Browsing",
    asOf: 1720000300000,
    windowMinutes: 60,
    samples: ["North", "West", "East"].flatMap((path, i) =>
      Array.from({ length: 5 }, (_, k) => ({
        path,
        service: "Office",
        at: 1720000000000 + 30000 * k,
        health: "pass" as const,
        rtt: 40 + i * 21 + k,
        jitter: 23 - i * 10,
        loss: 0,
        loaded: 121 - i * 25,
        down: 134 + 70 * i,
        up: 150 - 21 * i,
        stalls: 4 - i,
      })),
    ),
  },
  analyze({ workload, asOf, samples, windowMinutes }) {
    const value = (s: z.infer<typeof metric>) => {
      if (workload === "Download") return s.down;
      if (workload === "Upload") return s.up;
      if (workload === "Streaming")
        return s.down !== undefined && s.stalls !== undefined
          ? s.down * (1 - s.stalls / 100)
          : undefined;
      if (workload === "Gaming")
        return s.rtt !== undefined && s.jitter !== undefined && s.loss !== undefined
          ? s.rtt + 2 * s.jitter + 10 * s.loss
          : undefined;
      if (workload === "Calls")
        return s.loaded !== undefined && s.loss !== undefined ? s.loaded + 20 * s.loss : undefined;
      return s.rtt;
    };
    const speed = ["Download", "Upload", "Streaming"].includes(workload);
    const rows = groups(
      samples.filter((s) => s.at <= asOf && asOf - s.at <= windowMinutes * 60000),
      (s) => s.service,
    ).flatMap(([service, probes]) => {
      const result = groups(probes, (p) => p.path)
        .map(([path, items]) => {
          const latest = items.sort((a, b) => b.at - a.at).slice(0, 3);
          const values = latest.flatMap((s) =>
            s.health === "pass" && value(s) !== undefined ? [value(s)!] : [],
          );
          return {
            path,
            score:
              values.length === 3 && new Set(latest.map((x) => x.at)).size === 3
                ? round(median(values))
                : null,
            n: items.length,
          };
        })
        .sort((a, b) =>
          a.score === null
            ? 1
            : b.score === null
              ? -1
              : speed
                ? b.score - a.score
                : a.score - b.score,
        );
      return result.map((r, i) => [
        r.path,
        service,
        r.score,
        r.n,
        r.score === null ? "Insufficient evidence" : i === 0 ? "Preferred" : "Candidate",
      ]);
    });
    return {
      title: `${workload} · ${speed ? "higher is better" : "lower is better"}`,
      note: "Matched tunnels use three ICMP probes per link on request. ICMP only ranks round-trip time to the peer. Other workloads need matching observations. Service Routing authorization is separate.",
      columns: ["Path", "Service", "Score", "Samples", "Decision"],
      rows,
      chart: bars(
        rows.map((r) => String(r[0])),
        rows.map((r) => r[2] as number | null),
        speed ? "Mbps" : "ms",
        "Ranking",
      ),
    };
  },
});
