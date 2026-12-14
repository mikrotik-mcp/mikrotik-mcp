import { z } from "zod";
import { defineLab, instant, required } from "./model";
import { closure, diagram, node } from "./dependencies";
const evidence = node.extend({
  summary: z.string().min(1).max(500),
  state: z.enum(["supported", "disputed", "unverified"]),
  at: instant,
});
export const decision = defineLab({
  id: "explain_memory_decision",
  title: "Memory decision tree",
  group: "Knowledge",
  description:
    "Inspect a decision and its declared evidence chain. A disputed, missing or circular prerequisite prevents a supported verdict.",
  schema: z.object({ reasoning: z.array(evidence).min(1).max(200) }),
  example: {
    reasoning: [
      {
        name: "Keep West",
        kind: "Decision",
        requires: ["Capacity", "Policy"],
        state: "supported",
        summary: "Retain the primary path",
        at: 1720000300000,
      },
      {
        name: "Capacity",
        kind: "Observation",
        requires: ["Test 49"],
        state: "supported",
        summary: "Stable throughput exceeded threshold",
        at: 1720000200000,
      },
      {
        name: "Policy",
        kind: "Constraint",
        requires: [],
        state: "supported",
        summary: "Keep local destinations direct",
        at: 1720000000000,
      },
      {
        name: "Test 49",
        kind: "Trial",
        requires: [],
        state: "unverified",
        summary: "Client exit has not been verified",
        at: 1720000100000,
      },
    ],
  },
  analyze({ reasoning }) {
    const all = closure(reasoning),
      byName = new Map(reasoning.map((r) => [r.name, r]));
    required(byName.size === reasoning.length, "Use unique record identifiers.");
    const rows = all.map(({ node: n, all: links, missing, cycle }, i) => {
      const blockers = [...links].filter(
        (k) => byName.get(k)?.state !== "supported" || byName.get(k)!.at > reasoning[i].at,
      );
      const verdict = cycle
        ? "Cycle"
        : missing.length
          ? "Incomplete"
          : reasoning[i].state !== "supported"
            ? reasoning[i].state
            : blockers.length
              ? "Review"
              : "Supported";
      return [
        n.name,
        n.kind,
        reasoning[i].summary,
        verdict,
        blockers.join(", ") || null,
        new Date(reasoning[i].at).toISOString(),
      ];
    });
    return {
      title: `${String(rows[0][0])} · ${rows[0][3]}`,
      note: "Dependencies must predate the decision. Loaded revisions show documented lineage only. They start unverified.",
      columns: ["Node", "Kind", "Rationale", "State", "Check", "Recorded"],
      rows,
      chart: diagram(reasoning),
    };
  },
});
