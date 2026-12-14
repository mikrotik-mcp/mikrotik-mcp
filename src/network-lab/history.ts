import { z } from "zod";
import { defineLab, instant, label, percent, required } from "./model";
export const frame = z
  .object({
    at: instant,
    cpu: percent.optional(),
    memory: percent.optional(),
    reachable: z.boolean().nullable(),
    links: z
      .array(
        z
          .object({
            name: label,
            running: z.boolean(),
            rx: z.number().nonnegative().optional(),
            tx: z.number().nonnegative().optional(),
          })
          .strict(),
      )
      .max(256),
    gaps: z.array(label).max(64).optional(),
  })
  .strict();
export const change = z.object({ at: instant, source: label, title: z.string().max(512) });
export const recording = z.object({
  samples: z.array(frame).max(720).min(1),
  events: z.array(change).max(500),
});
export const example = {
  samples: Array.from({ length: 48 }, (_, i) => ({
    at: 1720000000000 + 30000 * i,
    cpu: Math.round(30 + 7 * Math.sin(i) + (i >= 19 && i < 32 ? 48 : 0)),
    memory: 51,
    reachable: i !== 24,
    links: ["uplink", "west", "east"].map((name, k) => ({
      name,
      running: k !== 1 || i < 19 || i >= 32,
      rx: Math.round((1 + k) * i * 123000 * (i < 20 ? 1 : 1.6)),
    })),
  })),
  events: [
    { at: 1720000550000, source: "mcp", title: "Changed preferred route" },
    { at: 1720000570000, source: "router-log", title: "West link down" },
    { at: 1720000960000, source: "router-log", title: "West link restored" },
  ],
};
export const clock = (t: number) => new Date(t).toISOString().slice(11, 19);
export const history = defineLab({
  id: "compare_network_states",
  group: "History",
  title: "Network time machine",
  description:
    "Compare two recorded samples and the intervening link, CPU, management and operator events. Positions are sample numbers, starting at one. End 0 selects the latest.",
  schema: recording.extend({
    start: z.number().int().min(1).max(720).default(1),
    end: z.number().int().min(0).max(720).default(0),
  }),
  example: { ...example, start: 1, end: 0 },
  analyze({ samples, events, start, end }) {
    const seq = [...samples].sort((a, b) => a.at - b.at).slice(start - 1, end || samples.length);
    required(
      seq.length >= 1 && start <= samples.length && end <= samples.length,
      "Choose positions within the recording.",
    );
    const first = seq[0],
      last = seq.at(-1)!;
    const actions = events.filter((e) => e.at >= first.at && e.at <= last.at);
    for (const [i, s] of seq.entries()) {
      const prev = seq[i - 1];
      for (const gap of s.gaps ?? []) actions.push({ at: s.at, source: "gap", title: gap });
      if (!prev) continue;
      if (prev.reachable !== s.reachable)
        actions.push({
          at: s.at,
          source: "management",
          title: s.reachable === null ? "Unknown" : s.reachable ? "Reachable" : "Unreachable",
        });
      const older = new Map(prev.links.map((l) => [l.name, l.running]));
      for (const l of s.links)
        if (older.has(l.name) && older.get(l.name) !== l.running)
          actions.push({
            at: s.at,
            source: "interface",
            title: l.name + (l.running ? " up" : " down"),
          });
    }
    const state = (f: typeof first, name: string) => {
      const l = f.links.find((a) => a.name === name);
      return l ? (l.running ? "up" : "down") : "unknown";
    };
    const names = [...new Set([first, last].flatMap((f) => f.links.map((l) => l.name)))];
    return {
      title: `${seq.length} samples · ${clock(first.at)} – ${clock(last.at)} UTC`,
      note: "Host recording times. Intermediate changes are correlations. Missing interfaces remain unknown.",
      columns: ["Time UTC", "Source", "Observation"],
      rows: actions
        .sort((a, b) => a.at - b.at)
        .slice(0, 1000)
        .map((e) => [new Date(e.at).toISOString(), e.source, e.title]),
      chart: {
        kind: "lines",
        unit: "%",
        labels: seq.map((s) => clock(s.at)),
        series: [
          { label: "CPU", values: seq.map((s) => s.cpu ?? null) },
          { label: "Memory", values: seq.map((s) => s.memory ?? null) },
        ],
      },
      details: {
        before: first,
        after: last,
        observations: actions.length,
        interfaces: names.map((name) => ({
          name,
          from: state(first, name),
          to: state(last, name),
        })),
      },
    };
  },
});
