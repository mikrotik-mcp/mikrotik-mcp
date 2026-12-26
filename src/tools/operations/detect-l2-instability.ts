import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, vlan } from "./read";
import { at, recent, windowMs } from "./timeline";

const input = z.object({
  window_ms: windowMs,
  min_moves: z.number().int().min(1).max(100).default(3),
  events: z
    .array(
      z.object({
        at,
        device: label,
        bridge: label,
        vlan_id: vlan,
        mac: z.mac(),
        port: label,
        root: label.optional(),
        broadcast_pps: z.number().nonnegative().optional(),
        context: z.enum(["roaming", "bonding"]).optional(),
      }),
    )
    .min(2)
    .max(2000),
});
export const detectL2Instability = defineTool({
  name: "detect_l2_instability",
  title: "Detect Layer 2 instability",
  description:
    "Correlate time-stamped bridge observations from logs or the flight recorder. Count MAC moves within each device, bridge and VLAN. Flag repeated moves alongside root or broadcast changes, retaining roaming and bonding explanations. Never disables ports.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    const samples = recent(a.events, a.window_ms);
    const prior = new Map<string, (typeof samples)[number]>(),
      counts = new Map<string, number>(),
      timeline = [];
    for (const e of samples) {
      const k = JSON.stringify([e.device, e.bridge, e.vlan_id, e.mac.toLowerCase()]),
        p = prior.get(k);
      prior.set(k, e);
      if (!p) continue;
      const moved = p.port !== e.port,
        root_change = !!(p.root && e.root && p.root !== e.root);
      const broadcast_spike =
        p.broadcast_pps !== undefined &&
        p.broadcast_pps > 0 &&
        (e.broadcast_pps ?? 0) > 3 * p.broadcast_pps;
      if (moved && !e.context) counts.set(k, (counts.get(k) ?? 0) + 1);
      if (moved || root_change || broadcast_spike)
        timeline.push({
          ...e,
          from: p.port,
          moved,
          root_change,
          broadcast_spike,
          unexplained_moves: counts.get(k) ?? 0,
        });
    }
    return JSON.stringify({
      timeline,
      review: timeline.filter((x) => x.unexplained_moves >= a.min_moves && !x.context),
      scope: "Movement and correlation only. Verify topology before intervention.",
    });
  },
});
