import { z } from "zod";
import { defineLab } from "./model";
import { recording, example, clock } from "./history";
export function cadence(
  seq: { cpu?: number; reachable: boolean | null; links: { name: string; running: boolean }[] }[],
  normal: number,
) {
  const recent = seq.slice(-4);
  const reason = recent.slice(-3).some((s) => s.reachable === false)
    ? "Management loss"
    : recent.slice(-3).some((s) => (s.cpu ?? 0) >= 90)
      ? "CPU pressure"
      : recent.some(
            (s, i) =>
              i > 0 &&
              s.links.some(
                (l) =>
                  !l.running && recent[i - 1].links.some((p) => p.name === l.name && p.running),
              ),
          )
        ? "Link down"
        : "Baseline";
  return { reason, seconds: reason === "Baseline" ? normal : Math.min(30, normal) };
}
export const adaptive = defineLab({
  id: "preview_adaptive_sampling",
  group: "Operations",
  title: "Adaptive sampling",
  description:
    "Rehearse the optional Flight Recorder cadence with recorded samples. A failed read, CPU pressure or a link going down selects 30 seconds for the next three reads.",
  schema: recording.extend({ baseline: z.number().int().min(30).max(300).default(120) }),
  example: { ...example, baseline: 120 },
  analyze({ samples, baseline }) {
    const seq = [...samples].sort((a, b) => a.at - b.at);
    const steps = seq.map((_, i) => cadence(seq.slice(Math.max(0, i - 3), i + 1), baseline));
    return {
      title: `${steps.filter((s) => s.seconds < baseline).length} accelerated intervals`,
      note: "Preview only. Opt in under Flight Recorder capture settings. Reads keep the existing retention and sample caps.",
      columns: ["Time UTC", "Trigger", "Next interval s"],
      rows: steps.map((s, i) => [clock(seq[i].at), s.reason, s.seconds]),
      chart: {
        kind: "lines",
        labels: seq.map((s) => clock(s.at)),
        series: [{ label: "Next read", values: steps.map((s) => s.seconds) }],
        unit: "s",
      },
    };
  },
});
