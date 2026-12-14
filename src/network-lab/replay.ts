import { z } from "zod";
import { defineLab, round } from "./model";
import { recording, example } from "./history";
export const replay = defineLab({
  id: "replay_network_incident",
  title: "Network replay",
  group: "History",
  description:
    "Reconstruct link changes and traffic rates from timestamped byte counters. Counter resets and missing samples leave gaps.",
  schema: recording.extend({ anonymize: z.boolean().default(true) }),
  example: { ...example, anonymize: true },
  analyze({ samples, events, anonymize }) {
    const seq = [...samples].sort((a, b) => a.at - b.at);
    const names = [...new Set(seq.flatMap((s) => s.links.map((l) => l.name)))].slice(0, 32);
    const maps = seq.map((s) => new Map(s.links.map((l) => [l.name, l])));
    const labels = seq.map((s) => new Date(s.at).toISOString());
    const series = names.map((name, j) => {
      const links = maps.map((m) => m.get(name));
      return {
        label: anonymize ? `Link ${j + 1}` : name,
        states: links.map((l) => l?.running ?? null),
        values: links.map((l, i) => {
          const p = links[i - 1];
          if (!l || !p || seq[i].at <= seq[i - 1].at) return null;
          const deltas = (["rx", "tx"] as const).flatMap((k) =>
            l[k] != null && p[k] != null ? [l[k]! - p[k]!] : [],
          );
          return deltas.length && deltas.every((v) => v >= 0)
            ? round((deltas.reduce((a, b) => a + b, 0) * 0.008) / (seq[i].at - seq[i - 1].at))
            : null;
        }),
      };
    });
    const rows = seq.map((s, i) => [
      labels[i],
      s.reachable === null ? null : s.reachable ? "Reachable" : "Unreachable",
      s.cpu ?? null,
      s.links.filter((l) => l.running).length,
      events
        .filter((e) => e.at <= s.at && e.at > (seq[i - 1]?.at ?? s.at - 1))
        .map((e) => (anonymize ? "Event" : e.title))
        .join(" · "),
    ]);
    return {
      title: "Recorded interface traffic",
      note: "First 32 interfaces. Width follows combined available RX and TX counters. Playback uses host time. Labels and event titles are hidden by default.",
      columns: ["Time", "Management", "CPU %", "Links up", "Events"],
      rows,
      chart: {
        kind: "replay",
        labels,
        series,
        unit: "Mbps",
        annotations: rows.map((r) => String(r[4])),
      },
    };
  },
});
