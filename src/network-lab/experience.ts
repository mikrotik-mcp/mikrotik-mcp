import { z } from "zod";
import { defineLab, label, instant, amount, groups, mean, round } from "./model";
export const observation = z.object({
  target: label,
  status: z.enum(["pass", "fail", "unknown"]),
  at: instant,
  ms: amount,
});
export const serviceExample = Array.from({ length: 40 }, (_, i) => ({
  target: ["Office", "Resolver", "Media", "Relay"][i % 4],
  status: i % 9 === 1 ? ("fail" as const) : ("pass" as const),
  at: 1720000000000 + i * 60000,
  ms: 30 + (i % 4) * 80 + Math.round(28 * Math.sin(i)),
}));
export const experience = defineLab({
  id: "score_service_experience",
  title: "Service experience",
  group: "Performance",
  description:
    "Compare availability and response time against a latency target. Unknown probes stay outside the score and reduce coverage.",
  schema: z.object({
    targetMs: z.number().min(1).max(60000).default(150),
    checks: z.array(observation).max(2500),
  }),
  example: { targetMs: 150, checks: serviceExample },
  analyze({ targetMs, checks }) {
    const stats = groups(checks, (c) => c.target).map(([name, s]) => {
      const known = s.filter((c) => c.status !== "unknown");
      const pass = known.filter((c) => c.status === "pass");
      const score = known.length
        ? round(
            mean(
              known.map((c) =>
                c.status === "fail" ? 0 : 70 + 30 * Math.min(1, targetMs / Math.max(1, c.ms)),
              ),
            ),
          )
        : null;
      return {
        name,
        score,
        coverage: round((100 * known.length) / s.length),
        fail: known.length - pass.length,
        pass: pass.length,
        ms: pass.length ? round(mean(pass.map((c) => c.ms))) : null,
      };
    });
    return {
      title: `Service quality · ${stats.length} targets`,
      note: "Each pass earns 70 points plus up to 30 for meeting the latency target. Failures earn zero. Saved service contracts measure from the MCP host.",
      columns: ["Target", "Score", "Coverage %", "Pass", "Fail", "Mean successful ms"],
      rows: stats.map((s) => [s.name, s.score, s.coverage, s.pass, s.fail, s.ms]),
      chart: {
        kind: "rings",
        unit: "/100",
        labels: stats.map((s) => s.name),
        series: [{ label: "Score", values: stats.map((s) => s.score) }],
      },
    };
  },
});
