import type { Bucket } from "../../types";

export type LocalQuery =
  | { kind: "limit"; metric: "cpuLoad" | "memUsedPct"; min: number }
  | { kind: "ports"; up: boolean }
  | { kind: "compare"; errors: boolean };

export function parseLocalQuery(input: string): LocalQuery | null {
  const q = input.trim().toLowerCase().replace(/\s+/g, " ");
  const limit =
    /^(cpu|ram|memory)(?: usage)?\s*(?:>| above | over )\s*(\d{1,3}(?:\.\d+)?)\s*%?$/.exec(q);
  if (limit && Number(limit[2]) <= 100)
    return {
      kind: "limit",
      metric: limit[1] === "cpu" ? "cpuLoad" : "memUsedPct",
      min: Number(limit[2]),
    };
  const ports = /^(?:interfaces?|ports?) (up|down)$/.exec(q);
  if (ports) return { kind: "ports", up: ports[1] === "up" };
  if (/^compare (calls|errors)$/.test(q)) return { kind: "compare", errors: q.endsWith("errors") };
  return null;
}

export function compareBuckets(series: Bucket[], errors: boolean) {
  if (series.length < 2 || series.length % 2) return null;
  const counts = series.map((b) => b.error + (errors ? 0 : b.ok));
  const split = counts.length / 2;
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  return { counts, first: sum(counts.slice(0, split)), last: sum(counts.slice(split)), split };
}
