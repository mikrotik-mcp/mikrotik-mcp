import { z } from "zod";
export const at = z
  .number()
  .int()
  .nonnegative()
  .max(8640000000000000)
  .describe("Unix epoch milliseconds");
export const windowMs = z
  .number()
  .int()
  .min(1)
  .max(86400000)
  .default(300000)
  .describe("Time before the newest supplied sample in milliseconds");
export function recent<T extends { at: number }>(samples: T[], window: number) {
  const sorted = [...samples].sort((a, b) => a.at - b.at);
  const end = sorted.at(-1)?.at ?? 0;
  return sorted.filter((x) => x.at >= end - window);
}
