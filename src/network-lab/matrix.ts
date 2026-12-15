import { z } from "zod";
import { defineLab, label, instant, amount, required } from "./model";
const edge = z.object({
  from: label,
  to: label,
  at: instant,
  state: z.enum(["pass", "fail", "unknown"]),
  rttMs: amount.optional(),
});
const nodes = ["Home", "Office", "North", "South", "Studio"];
export const matrix = defineLab({
  id: "network_connectivity_matrix",
  title: "Connectivity matrix",
  group: "Routing",
  description:
    "Compare the last observed result in each direction. Stale, unavailable and untested paths remain unknown.",
  schema: z.object({
    asOf: instant,
    maxAgeMinutes: z.number().min(1).max(525600).default(60),
    nodes: z.array(label).min(1).max(40),
    edges: z.array(edge).max(2000),
  }),
  example: {
    asOf: 1720000100000,
    maxAgeMinutes: 60,
    nodes,
    edges: nodes.flatMap((from, i) =>
      nodes.slice(0, 4).map((to, j) => ({
        from,
        to,
        at: 1720000000000,
        state: i + j === 4 ? ("fail" as const) : ("pass" as const),
        rttMs: (i + 1) * 16 + j * 4,
      })),
    ),
  },
  analyze({ asOf, nodes, edges, maxAgeMinutes }) {
    required(new Set(nodes).size === nodes.length, "Use unique node names.");
    const latest = new Map(
      [...edges]
        .filter((e) => e.at <= asOf)
        .sort((a, b) => a.at - b.at)
        .map((e) => [JSON.stringify([e.from, e.to]), e]),
    );
    const rows: (string | number | null)[][] = [];
    const series = nodes.map((from) => ({
      label: from,
      values: nodes.map((to) => {
        if (from === to) return null;
        const edge = latest.get(JSON.stringify([from, to]));
        const state = !edge
          ? "Untested"
          : asOf - edge.at > maxAgeMinutes * 60000
            ? "Stale"
            : edge.state;
        rows.push([
          from,
          to,
          state,
          edge?.rttMs ?? null,
          edge ? new Date(edge.at).toISOString() : null,
        ]);
        return state === "pass" ? 1 : state === "fail" ? 0 : null;
      }),
    }));
    return {
      title: `${nodes.length} nodes · ${
        rows.filter((r) => r[2] === "pass").length
      } verified directions`,
      note: "Rows send and columns receive. MCP host latency includes the management handshake. Router pairs use completed bandwidth tests. Reverse directions need separate evidence.",
      columns: ["From", "To", "Outcome", "Elapsed ms", "Observed"],
      rows,
      chart: { kind: "matrix", labels: nodes, series, unit: "" },
    };
  },
});
