import { z } from "zod";
import { defineLab, instant, label } from "./model";
import { closure, diagram, node } from "./dependencies";
const evidence = node
  .extend({
    summary: z.string().min(1).max(500),
    state: z.enum(["supported", "disputed", "unverified"]),
    subjectId: label
      .optional()
      .describe(
        "Stable ID shared by checks of the same property and scope. Use distinct IDs for different tests on one device.",
      ),
    at: instant.describe(
      "When the decision was made or the check finished, in UTC epoch milliseconds.",
    ),
    availableAt: instant
      .optional()
      .describe(
        "When the agent first had the result, in UTC epoch milliseconds. Defaults to at and cannot precede it.",
      ),
  })
  .strict()
  .refine((item) => item.availableAt === undefined || item.availableAt >= item.at, {
    path: ["availableAt"],
    message: "availableAt cannot precede at.",
  });

type Evidence = z.infer<typeof evidence>;

/** Report uncited results without adding dependencies or changing the historical verdict. */
function unlinkedChecks(current: Evidence, checks: Evidence[], links: Set<string>): string | null {
  if (current.kind.toLowerCase() !== "decision") return null;
  const latest = new Map<string, number>();
  for (const check of checks) {
    if (check.subjectId && links.has(check.name)) {
      latest.set(check.subjectId, Math.max(latest.get(check.subjectId) ?? -1, check.at));
    }
  }
  const warnings: string[] = [];
  for (const check of checks) {
    if (!check.subjectId || links.has(check.name)) continue;
    const citedAt = latest.get(check.subjectId);
    const available = check.availableAt ?? check.at;
    if (citedAt === undefined || check.at <= citedAt || available > current.at) continue;
    warnings.push(
      `${check.name} (${check.state}, checked ${new Date(check.at).toISOString()}, available ${new Date(available).toISOString()})`,
    );
  }
  return warnings.join("; ") || null;
}

export const decision = defineLab({
  id: "explain_memory_decision",
  title: "Memory decision tree",
  group: "Knowledge",
  description:
    "Review a decision against the evidence available to the agent at that time. Supply availableAt for delayed results. Give repeated checks the same subjectId to flag newer results outside a Decision's dependency chain without changing its verdict.",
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
        state: "supported",
        summary: "Client exit verified, but the result arrived after the decision",
        at: 1720000100000,
        availableAt: 1720000301000,
      },
    ],
  },
  analyze({ reasoning }) {
    const byName = new Map(reasoning.map((r) => [r.name, r]));
    const checks = reasoning.filter((r) => r.subjectId && r.kind.toLowerCase() !== "decision");
    const rows = closure(reasoning).map(({ all: links, missing, cycle }, i) => {
      const current = reasoning[i];
      const late: string[] = [];
      const laterChecks: string[] = [];
      const blockers: string[] = [];
      for (const name of links) {
        const prerequisite = byName.get(name);
        const unavailable =
          prerequisite && (prerequisite.availableAt ?? prerequisite.at) > current.at;
        if (prerequisite?.state !== "supported" || unavailable) blockers.push(name);
        if (unavailable) {
          if (prerequisite.at > current.at) laterChecks.push(name);
          else late.push(name);
        }
      }
      const verdict = cycle
        ? "Cycle"
        : missing.length
          ? "Incomplete"
          : current.state !== "supported"
            ? current.state
            : blockers.length
              ? "Review"
              : "Supported";
      return [
        current.name,
        current.kind,
        current.summary,
        verdict,
        blockers.join(", ") || null,
        new Date(current.at).toISOString(),
        new Date(current.availableAt ?? current.at).toISOString(),
        late.join(", ") || null,
        laterChecks.join(", ") || null,
        ...(checks.length ? [unlinkedChecks(current, checks, links)] : []),
      ];
    });
    return {
      title: `${String(rows[0][0])} · ${rows[0][3]}`,
      note: "Each row uses its own event time as the cutoff. Availability defaults to the event time. Late results remain visible for review. Imported revisions start unverified.",
      columns: [
        "Node",
        "Kind",
        "Rationale",
        "State",
        "Check",
        "Recorded",
        "Available",
        "Received after decision",
        "Checked after decision",
        ...(checks.length ? ["Newer unlinked checks"] : []),
      ],
      rows,
      chart: diagram(reasoning),
    };
  },
});
