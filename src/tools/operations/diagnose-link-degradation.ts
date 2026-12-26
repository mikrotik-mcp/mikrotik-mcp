import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { report, label, scope } from "./read";
import { linkSample } from "./link";

const input = z.object({
  local_port: label,
  peer_device: label.optional(),
  peer_port: label.optional(),
  sample_seconds: z.number().min(0.1).max(5).default(1),
});
export const diagnoseLinkDegradation = defineTool({
  name: "diagnose_link_degradation",
  title: "Diagnose Ethernet link degradation",
  description:
    "Sample one or both authorized ends twice. Compare rate and duplex, optical loss flags, error and drop deltas. Missing module telemetry stays unknown. Decreasing counters indicate a reset or wrap. No cable tests.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    if (!!a.peer_device !== !!a.peer_port) return "Error: Supply both peer fields.";
    const targets = [
      ctx,
      ...(a.peer_device ? scope([a.peer_device], "diagnose_link_degradation", ctx) : []),
    ];
    const sample = () =>
      Promise.all(targets.map((c, i) => linkSample(c, i ? a.peer_port! : a.local_port)));
    const first = await sample();
    await new Promise((r) => setTimeout(r, a.sample_seconds * 1000));
    const last = await sample();
    const ends = last.map((v, i) => {
      const start = first[i]!,
        delta: Record<string, number | null> = {};
      for (const [k, n] of Object.entries(v.counters)) {
        const old = start.counters[k];
        delta[k] = old === undefined || n < old ? null : n - old;
      }
      return {
        ...v,
        elapsed_ms: v.at - start.at,
        delta,
        reset_or_wrap: Object.keys(delta).filter(
          (k) => delta[k] === null && start.counters[k] !== undefined,
        ),
        increasing: Object.keys(delta).filter((k) => (delta[k] ?? 0) > 0),
        changed: start.status !== v.status || start.rate !== v.rate,
      };
    });
    const mismatch = ["rate", "duplex"].filter(
      (k) => new Set(ends.map((e) => e[k as "rate" | "duplex"]).filter(Boolean)).size > 1,
    );
    return report(ctx, { ends, mismatch });
  },
});
