import { z } from "zod";
import { check, validateIntent } from "./intent";
import type { FlightSample } from "../flight-recorder/model";

export const actions = ["journal", "freeze", "propose failover", "switch route"] as const;
export const flow = z
  .object({
    name: z.string().trim().min(1).max(64),
    enabled: z.boolean(),
    trigger: check,
    guards: z.array(check).max(4),
    consecutive: z.number().int().min(1).max(10),
    cooldown: z.number().int().min(60).max(86400),
    action: z.enum(actions),
    route: z.object({ policyId: z.uuid(), table: z.string().min(1).max(64) }).optional(),
  })
  .refine((f) => f.action !== "switch route" || !!f.route, "Choose a policy and backup table.");
export type Flow = z.output<typeof flow>;
export const workflowInput = z.object({
  flows: z
    .array(flow)
    .max(8)
    .refine(
      (list) => new Set(list.map((f) => f.name)).size === list.length,
      "Use distinct workflow names",
    ),
  revision: z.number().int().nonnegative(),
});
export function evaluateFlow(f: Flow, samples: FlightSample[], interval: number, last?: number) {
  const recent = samples.slice(-f.consecutive),
    latest = recent.at(-1);
  if (!latest || recent.length < f.consecutive) return "pending";
  if (recent.some((s, i) => i > 0 && s.at - recent[i - 1].at > interval * 2000)) return "gap";
  const states = recent.map((s) => validateIntent([f.trigger], s)[0].status);
  if (states.includes("unknown")) return "unknown";
  if (states.includes("pass")) return "idle";
  if (validateIntent(f.guards, latest).some((g) => g.status !== "pass")) return "guarded";
  if (last !== undefined && latest.finishedAt - last < f.cooldown * 1000) return "cooldown";
  return "fire";
}
export function replayFlow(f: Flow, samples: FlightSample[], interval: number) {
  let last: number | undefined;
  return samples.map((s, i) => {
    const state = evaluateFlow(
      f,
      samples.slice(Math.max(0, i - f.consecutive + 1), i + 1),
      interval,
      last,
    );
    if (state === "fire") last = s.finishedAt;
    return { at: s.finishedAt, state };
  });
}
