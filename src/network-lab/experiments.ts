import { z } from "zod";
import { defineLab, label, amount, required, median, round } from "./model";
export function schedule(n: number, repeats: number) {
  return Array.from({ length: repeats }, (_, r) =>
    Array.from({ length: n }, (_, i) => (i + r) % n),
  ).flat();
}
export const experiments = defineLab({
  id: "compare_network_experiments",
  title: "Network experiments",
  group: "Performance",
  description:
    "Plan a balanced order or compare repeated tests. First variant is the baseline. Supply null for failed runs. Include measured exit and equivalent load settings to label the comparison.",
  schema: z.object({
    metric: z.enum(["Download", "Upload", "Latency", "History"]),
    repetitions: z.number().int().min(2).max(10),
    variants: z
      .array(
        z.object({
          name: label,
          exit: label.optional(),
          conditions: label.optional(),
          samples: z.array(amount.nullable()).max(10),
        }),
      )
      .min(1)
      .max(12),
  }),
  example: {
    metric: "Download",
    repetitions: 5,
    variants: [
      [160, 172, 174, 168, 173],
      [201, 202, 200, 192, 209],
      [167, 183, 177, 200, 162],
    ].map((samples, i) => ({
      name: ["Baseline", "Variant A", "Variant B"][i],
      samples,
      exit: "West",
      conditions: "Same workload",
    })),
  },
  analyze({ metric, repetitions, variants }) {
    required(
      new Set(variants.map((v) => v.name)).size === variants.length,
      "Give each variant a unique label.",
    );
    const history = metric === "History";
    required(history || variants.length >= 2, "Choose at least two variants.");
    const base = variants[0];
    const rows = variants.map((v) => {
      const valid = v.samples.slice(0, repetitions).filter((x): x is number => x !== null);
      const mid = valid.length ? median(valid) : null;
      const delta = v.samples
        .slice(0, repetitions)
        .flatMap((x, i) =>
          x === null || base.samples[i] == null
            ? []
            : [(x - base.samples[i]!) * (metric === "Latency" ? -1 : 1)],
        );
      const comparable =
        v.exit && v.exit === base.exit && v.conditions && v.conditions === base.conditions;
      const state =
        v === base
          ? "Baseline"
          : delta.length < repetitions
            ? "Incomplete"
            : !comparable
              ? "Verify conditions"
              : delta.length < 3
                ? "Few trials"
                : delta.every((x) => x > 0)
                  ? "Consistent gain"
                  : delta.every((x) => x < 0)
                    ? "Consistent loss"
                    : "Mixed";
      return [
        v.name,
        valid.length,
        mid === null ? null : round(mid),
        mid === null ? null : round(median(valid.map((x) => Math.abs(mid - x)))),
        !history && delta.length ? round(median(delta)) : null,
        history ? "Unpaired" : state,
      ];
    });
    return {
      title: history ? "Historical rates · Mbps" : `${metric} · ${repetitions} rounds`,
      note: history
        ? "Each row shows one direction and job configuration, up to 10 runs in chronological order. Historical runs are unpaired. Missing and failed results stay blank."
        : "Gain is the median paired improvement. MAD measures dispersion. Consistency is descriptive, not statistical significance. Inspect the execution order below.",
      columns: ["Variant", "Completed", "Median", "MAD", "Gain", "Evidence"],
      rows,
      chart: {
        kind: "lines",
        unit: metric === "Latency" ? "ms" : "Mbps",
        labels: Array.from({ length: repetitions }, (_, i) => `Run ${i + 1}`),
        series: variants.map((v) => ({
          label: v.name,
          values: Array.from({ length: repetitions }, (_, i) => v.samples[i] ?? null),
        })),
      },
      details: {
        order: history ? [] : schedule(variants.length, repetitions).map((i) => variants[i].name),
        variants,
      },
    };
  },
});
