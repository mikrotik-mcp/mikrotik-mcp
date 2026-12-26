import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label } from "./read";
import { at } from "./timeline";

const input = z.object({
  incident_id: label,
  expected_primary: label,
  contracts: z.array(label).min(1).max(16),
  stable_seconds: z.number().int().min(1).max(86400).default(30),
  max_gap_seconds: z.number().positive().max(3600).default(60),
  samples: z
    .array(
      z.object({
        at,
        path: label.optional(),
        checks: z.record(label, z.enum(["pass", "fail", "unknown"])),
      }),
    )
    .min(2)
    .max(4096),
});
export const verifyWanRecovery = defineTool({
  name: "verify_wan_recovery",
  title: "Verify WAN recovery",
  description:
    "Analyze recorded observations for one incident. Separate primary link loss, service restoration on a backup, and stable return to the expected primary. Gaps larger than max_gap_seconds break the stability window. No live outage.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    const sorted = [...a.samples].sort((x, y) => x.at - y.at);
    const good = (s: (typeof sorted)[number]) => a.contracts.every((k) => s.checks[k] === "pass");
    const down = sorted.find((s) => a.contracts.some((k) => s.checks[k] === "fail"));
    const failedOver = sorted.find((s) => s.path && s.path !== a.expected_primary);
    const start = down?.at ?? failedOver?.at;
    let stable: number | undefined, previous: number | undefined;
    for (const s of sorted) {
      if (start === undefined || s.at < start) continue;
      if (previous !== undefined && s.at - previous > a.max_gap_seconds * 1000) stable = undefined;
      previous = s.at;
      if (!good(s) || s.path !== a.expected_primary) stable = undefined;
      else stable ??= s.at;
    }
    const restored = down ? sorted.find((s) => s.at > down.at && good(s)) : undefined;
    return JSON.stringify({
      incident_id: a.incident_id,
      first_failure: down?.at,
      backup_at: failedOver?.at,
      observed_outage_ms: restored && down ? restored.at - down.at : null,
      stable_primary_since:
        stable !== undefined &&
        previous !== undefined &&
        previous - stable >= a.stable_seconds * 1000
          ? stable
          : null,
      service_recovery: a.contracts.map((name) => ({
        name,
        first_pass_after_failure: down
          ? sorted.find((s) => s.at > down.at && s.checks[name] === "pass")?.at
          : undefined,
      })),
    });
  },
});
