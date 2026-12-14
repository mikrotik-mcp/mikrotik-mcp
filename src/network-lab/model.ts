import { z } from "zod";
export const label = z.string().trim().min(1).max(120);
export const count = z.number().int().min(0).max(1e12);
export const amount = z.number().min(0).max(1e12);
export const percent = z.number().min(0).max(100);
export const instant = z
  .number()
  .int()
  .min(0)
  .max(8640000000000000)
  .describe("UTC epoch milliseconds");
export const round = (n: number) => Math.round(n * 100) / 100;
export const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
export function median(a: number[]) {
  const seq = [...a].sort((a, b) => a - b);
  return (seq[Math.floor(seq.length / 2)] + seq[Math.floor((seq.length - 1) / 2)]) / 2;
}
export function groups<T>(rows: T[], key: (r: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(row);
  }
  return [...map.entries()];
}
export type Cell = string | number | null;
export interface Series {
  states?: (boolean | null)[];
  label: string;
  values: (number | null)[];
}
export interface Report {
  title: string;
  note: string;
  columns: string[];
  rows: Cell[][];
  chart?: {
    annotations?: string[];
    kind: "lines" | "bars" | "timeline" | "matrix" | "graph" | "replay" | "rings";
    unit: string;
    labels: string[];
    series: Series[];
  };
  details?: unknown;
}
export interface Lab {
  id: string;
  title: string;
  group: "Performance" | "Routing" | "Operations" | "Knowledge" | "History";
  description: string;
  example: Record<string, unknown>;
  schema: z.ZodObject;
  run: (data: unknown) => Report;
}
export function defineLab<S extends z.ZodRawShape>(
  def: Omit<Lab, "schema" | "run" | "example"> & {
    schema: z.ZodObject<S>;
    example: z.input<z.ZodObject<S>>;
    analyze: (data: z.output<z.ZodObject<S>>) => Report;
  },
): Lab {
  return {
    ...def,
    example: def.example as Record<string, unknown>,
    run: (data) => def.analyze(def.schema.strict().parse(data)),
  };
}
export function required(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function bars(
  labels: string[],
  values: (number | null)[],
  unit: string,
  metric: string,
): Report["chart"] {
  return { kind: "bars", unit, labels, series: [{ label: metric, values }] };
}
