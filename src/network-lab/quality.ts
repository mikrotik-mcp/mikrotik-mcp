import { z } from "zod";
import { defineLab, bars, label, amount, groups, round } from "./model";
import { labFixtures } from "./fixtures";
export const quality = defineLab({
  id: "evaluate_tool_quality",
  title: "Tool quality lab",
  group: "Knowledge",
  description:
    "Compare recorded failures and latency, or replay JSON inputs against the offline Network Lab allowlist and check expected result titles. No router command is executed.",
  schema: z.object({
    calls: z
      .array(z.object({ tool: label, failed: z.boolean(), ms: amount }))
      .max(500)
      .default([]),
    fixtures: z
      .array(z.object({ tool: label, input: z.string().max(32000), expectTitle: label }))
      .max(32)
      .default([]),
  }),
  example: {
    calls: [],
    fixtures: [
      {
        tool: "review_router_script",
        input: JSON.stringify({ script: ":log info 1", permissions: [] }),
        expectTitle: "0 findings",
      },
      {
        tool: "review_router_script",
        input: JSON.stringify({ script: "{", permissions: [] }),
        expectTitle: "1 findings",
      },
    ],
  },
  analyze({ calls, fixtures }) {
    const outcomes = fixtures.map((f) => {
      const lab = labFixtures.find((l) => l.id === f.tool);
      if (!lab) return { tool: f.tool, result: "Unsupported" };
      try {
        return {
          tool: f.tool,
          result: lab.run(JSON.parse(f.input)).title.includes(f.expectTitle) ? "Pass" : "Mismatch",
        };
      } catch {
        return { tool: f.tool, result: "Rejected input" };
      }
    });
    const grouped = groups(calls, (c) => c.tool);
    const rows = grouped.map(([name, items]) => {
      const sorted = items.map((c) => c.ms).sort((a, b) => a - b);
      const fails = items.filter((c) => c.failed).length;
      return [
        name,
        items.length,
        fails,
        round((fails * 100) / items.length),
        sorted[Math.ceil(items.length * 0.95) - 1],
        "Recorded",
      ];
    });
    for (const o of outcomes)
      rows.push([
        o.tool,
        1,
        o.result === "Pass" ? 0 : 1,
        o.result === "Pass" ? 0 : 100,
        "—",
        o.result,
      ]);
    return {
      title: `${calls.length} recorded calls · ${outcomes.length} replay cases`,
      note: "Recorded calls contribute latency and error rates only. Replays run pure analyzers. Unknown tool names fail closed.",
      columns: ["Tool", "Runs", "Failures", "Error %", "p95 ms", "Mode"],
      rows,
      chart: bars(
        rows.map((r) => String(r[0])),
        rows.map((r) => Number(r[3])),
        "%",
        "Error rate",
      ),
      details: { outcomes, available: labFixtures.map((l) => l.id) },
    };
  },
});
