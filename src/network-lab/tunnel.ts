import { z } from "zod";
import { amount, defineLab, label, mean, median, percent, required, round } from "./model";
const sample = amount.nullable();
const path = z
  .object({
    name: label,
    protocol: z.enum(["tcp", "udp", "interface"]),
    connections: z.number().int().min(1).max(1024).optional(),
    elapsedSeconds: z.array(z.number().positive()).min(1).max(240).optional(),
    intervalSeconds: z.number().positive().max(120),
    exit: label.optional(),
    rxMbps: z.array(sample).min(1).max(240),
    txMbps: z.array(sample).max(240).optional(),
    idleMs: amount.optional(),
    loadedMs: amount.optional(),
    cpu: percent.optional(),
    remoteCpu: percent.optional(),
    mtu: z.number().int().min(576).max(9216).optional(),
    lossPct: percent.optional(),
    capMbps: amount.optional(),
  })
  .strict();
function profile(values: (number | null)[]) {
  const measured = values.filter((x): x is number => x !== null);
  const n = Math.max(1, Math.floor(values.length / 4));
  const first = values.slice(0, n).filter((x): x is number => x !== null);
  const later = values.slice(Math.floor(values.length / 2)).filter((x): x is number => x !== null);
  const start = first.length ? mean(first) : null;
  const sustained =
    values.length >= 4 && later.length >= Math.ceil(values.length * 0.4) ? median(later) : null;
  const decay = start && sustained !== null ? round((100 * (start - sustained)) / start) : null;
  const dropAt =
    start && values.length >= 4
      ? values.findIndex(
          (v, i) =>
            i >= n &&
            v !== null &&
            v < start * 0.8 &&
            values[i + 1] != null &&
            values[i + 1]! < start * 0.8,
        )
      : -1;
  return {
    samples: measured.length,
    startMbps: start === null ? null : round(start),
    sustainedMbps: sustained === null ? null : round(sustained),
    sustainedMBps: sustained === null ? null : round(sustained / 8),
    decayPct: decay,
    dropSample: dropAt < 0 ? null : dropAt + 1,
  };
}
export const tunnel = defineLab({
  id: "analyze_tunnel_performance",
  title: "Tunnel intelligence",
  group: "Performance",
  description:
    "Compare sampled tunnel RX and TX in Mbps, sustained rates, decay and latency under load. Use null for gaps. Keep each run separate.",
  schema: z.object({
    direction: z.enum(["Download", "Upload"]).default("Download"),
    paths: z.array(path).min(1).max(12),
  }),
  example: {
    direction: "Download",
    paths: ["North · WireGuard", "West · GRE", "East · TCP"].map((name, i) => ({
      name,
      protocol: "tcp" as const,
      connections: 4,
      intervalSeconds: 2,
      idleMs: 63,
      loadedMs: [146, 72, 87][i],
      cpu: [94, 43, 61][i],
      exit: "Lab gateway",
      rxMbps: Array.from({ length: 30 }, (_, j) =>
        Math.round(
          [
            334 - 212 / (1 + Math.exp(6 - j)),
            244 - 16 * Math.sin(j / 9),
            179 + 16 * Math.sin(j / 4),
          ][i] +
            8 * Math.cos(j * 2.7 + i),
        ),
      ),
      txMbps: Array.from({ length: 30 }, (_, j) =>
        Math.round(170 - i * 21 + 12 * Math.sin(j / 3 + i)),
      ),
    })),
  },
  analyze({ paths, direction }) {
    const upload = direction === "Upload";
    for (const p of paths) {
      if (p.protocol !== "interface") required(p.connections, "Specify the test connection count.");
      if (p.elapsedSeconds) {
        const times = p.elapsedSeconds;
        required(
          times.length === p.rxMbps.length &&
            (!p.txMbps || times.length === p.txMbps.length) &&
            times.every((t, i) => !i || t > times[i - 1]),
          "Provide increasing elapsed times for each sample.",
        );
      }
    }
    const data = paths.map((p) => {
      const rx = profile(p.rxMbps),
        tx = profile(p.txMbps ?? []),
        d = upload ? tx : rx;
      const delay =
        p.loadedMs !== undefined && p.idleMs !== undefined ? round(p.loadedMs - p.idleMs) : null;
      const notes = [
        p.protocol !== "interface" && !p.exit && "Verify exit",
        d.sustainedMbps === null && "Need more samples",
        d.dropSample && "Two samples below 80%",
        Math.max(p.cpu ?? 0, p.remoteCpu ?? 0) >= 90 && "High CPU",
        delay !== null && delay > 50 && "Latency under load",
        p.lossPct && "Packet loss",
        !upload &&
          p.capMbps &&
          d.sustainedMbps !== null &&
          d.sustainedMbps >= 0.95 * p.capMbps &&
          "Near test cap",
      ].filter(Boolean);
      return {
        name: p.name,
        rx,
        tx,
        delay,
        notes,
        dropSeconds: d.dropSample
          ? (p.elapsedSeconds?.[d.dropSample - 1] ?? d.dropSample * p.intervalSeconds)
          : null,
      };
    });
    const times = [
      ...new Set(
        paths.flatMap((p) =>
          (upload ? (p.txMbps ?? []) : p.rxMbps).map(
            (_, i) =>
              p.elapsedSeconds?.[i] ?? Math.round((i + 1) * p.intervalSeconds * 1000) / 1000,
          ),
        ),
      ),
    ].sort((a, b) => a - b);
    required(times.length, "No samples for this direction");
    const series = paths.map((p) => {
      const seq = upload ? (p.txMbps ?? []) : p.rxMbps;
      const entries = new Map(
        seq.map((v, i) => [
          p.elapsedSeconds?.[i] ?? Math.round((i + 1) * p.intervalSeconds * 1000) / 1000,
          v,
        ]),
      );
      return { label: p.name, values: times.map((t) => entries.get(t) ?? null) };
    });
    const comparable = paths.every(
      (p) =>
        p.exit &&
        p.exit === paths[0].exit &&
        p.protocol === paths[0].protocol &&
        p.connections === paths[0].connections &&
        p.intervalSeconds === paths[0].intervalSeconds &&
        (upload
          ? !!p.txMbps?.length && p.txMbps.length === paths[0].txMbps?.length
          : p.rxMbps.length === paths[0].rxMbps.length) &&
        p.capMbps === paths[0].capMbps,
    );
    return {
      title: `${direction} over time`,
      note: paths.some((p) => p.protocol === "interface")
        ? "Observed traffic on running tunnels. RX enters the selected router, TX leaves it. Traffic varies with demand and cannot establish link capacity."
        : `${
            comparable
              ? "Matched declared test settings. "
              : "Verify exits, duration, protocol and limits before comparing paths. "
          }Start uses the first quarter. Sustained speed is the median of the last half. Averages alone cannot establish decay.`,
      columns: ["Path", "Start Mbps", "Stable MB/s", "Drop %", "Onset s", "Added ms", "Evidence"],
      rows: data.map((r) => {
        const d = upload ? r.tx : r.rx;
        return [
          r.name,
          d.startMbps,
          d.sustainedMBps,
          d.decayPct,
          r.dropSeconds,
          r.delay,
          r.notes.join(" · ") || "No flags",
        ];
      }),
      chart: { kind: "lines", unit: "Mbps", labels: times.map((t) => `${t}s`), series },
      details: data,
    };
  },
});
