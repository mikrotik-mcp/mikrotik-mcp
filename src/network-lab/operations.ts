import { z } from "zod";
import { defineLab, bars, label, instant, count, groups } from "./model";
const call = z.object({
  agent: label,
  tool: label,
  device: label,
  at: instant,
  durationMs: count,
  write: z.boolean(),
  phase: z.enum(["waiting", "running", "completed", "failed", "approval"]),
});
export const operations = defineLab({
  id: "analyze_agent_operations",
  title: "AI operations center",
  group: "Operations",
  description:
    "Inspect tool duration, queue state and concurrent operations on each device. Overlaps involving a write warrant review.",
  schema: z.object({ calls: z.array(call).max(500), activeOnly: z.boolean().default(false) }),
  example: {
    calls: ["router-a", "router-b", "router-a", "router-a"].map((device, i) => ({
      agent: i % 2 ? "Claude" : "Codex",
      device,
      tool: ["list_routes", "check_health", "get_interfaces", "apply_plan"][i],
      at: 1700000000000 + i * 300,
      durationMs: 2200 - i * 120,
      phase: i === 3 ? ("approval" as const) : ("running" as const),
      write: i === 3,
    })),
    activeOnly: false,
  },
  analyze({ calls, activeOnly }) {
    const active = calls.filter((c) => !["completed", "failed"].includes(c.phase));
    const view = activeOnly ? active : calls;
    const byAgent = groups(view, (c) => c.agent);
    const rows = view.map((c) => {
      const conflicts =
        c.device === "Host"
          ? []
          : calls.filter(
              (b) =>
                b !== c &&
                b.device === c.device &&
                (b.write || c.write) &&
                b.at < c.at + c.durationMs &&
                c.at < b.at + b.durationMs,
            );
      return [
        c.tool,
        c.device,
        c.agent,
        c.phase,
        c.durationMs,
        c.write ? "Write" : "Read",
        conflicts
          .map((b) => b.tool)
          .slice(0, 6)
          .join(", ") || null,
      ];
    });
    return {
      title: `${active.length} active · ${calls.length - active.length} finished`,
      note: "Snapshot of this MCP process. Active calls include guard time. Completed history uses transport when the client name is unavailable. A shared device does not establish a conflict.",
      columns: ["Tool", "Target", "Client", "State", "ms", "Access", "Potential overlap"],
      rows,
      chart: bars(
        byAgent.map(([k]) => k),
        byAgent.map(([, a]) => a.reduce((n, c) => n + c.durationMs, 0)),
        "ms",
        "Total call time",
      ),
    };
  },
});
