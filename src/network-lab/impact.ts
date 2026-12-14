import { z } from "zod";
import { defineLab, label, required, bars, groups } from "./model";
import { closure, graph, inventory } from "./dependencies";
export const impact = defineLab({
  id: "assess_change_impact",
  title: "Change impact",
  group: "Routing",
  description:
    "Trace direct and downstream exposure, critical objects and post-change checks. Verify management, backup, rollback and service health separately.",
  schema: graph.extend({
    changes: z.array(label).min(1).max(64),
    backupVerified: z.boolean().default(false),
    rollbackReady: z.boolean().default(false),
    checks: z.array(z.object({ name: label, result: z.enum(["pass", "fail", "unknown"]) })).max(64),
  }),
  example: {
    nodes: inventory,
    changes: ["North"],
    backupVerified: true,
    rollbackReady: false,
    checks: [
      { name: "Management", result: "pass" },
      { name: "VPN delivery", result: "unknown" },
    ],
  },
  analyze({ nodes, changes, backupVerified, rollbackReady, checks }) {
    const all = closure(nodes);
    required(
      changes.every((k) => nodes.some((n) => n.name === k)),
      "Each changed object must be present in the graph.",
    );
    const affected = all.filter((a) => changes.some((k) => k === a.node.name || a.all.has(k)));
    const kinds = groups(affected, (a) => a.node.kind);
    const gaps = [
      ...(!backupVerified ? ["Verify a backup"] : []),
      ...(!rollbackReady ? ["Prepare rollback"] : []),
      ...(!checks.length ? ["Define health checks"] : []),
      ...checks.filter((c) => c.result !== "pass").map((c) => `${c.name} · ${c.result}`),
      ...(all.some((a) => a.missing.length || a.cycle) ? ["Resolve incomplete dependencies"] : []),
    ];
    const risk =
      checks.some((c) => c.result === "fail") || affected.some((a) => a.node.critical)
        ? "High"
        : gaps.length
          ? "Unknown"
          : "Review";
    return {
      title: `${risk} · ${affected.length} objects exposed`,
      note: gaps.length
        ? gaps.join(" · ")
        : "Declared checks passed. Confirm actual reachability and review the plan separately.",
      columns: ["Object", "Kind", "Exposure", "Dependency", "Critical"],
      rows: affected.map((a) => [
        a.node.name,
        a.node.kind,
        changes.includes(a.node.name) ? "Direct" : "Downstream",
        changes.filter((k) => a.all.has(k)).join(", ") || null,
        a.node.critical ? "Yes" : "No",
      ]),
      chart: bars(
        kinds.map((t) => t[0]),
        kinds.map((t) => t[1].length),
        "objects",
        "Affected",
      ),
      details: { checks, gaps, risk, authorized: false },
    };
  },
});
