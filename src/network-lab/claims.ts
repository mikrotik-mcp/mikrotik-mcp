import { z } from "zod";
import { defineLab, bars, label, instant, groups, count, round } from "./model";
const fact = z.object({
  id: count,
  revision: count,
  entity: z.string().min(1).max(200),
  key: label.nullable(),
  value: z.string().min(1).max(8000),
  kind: label,
  confidence: z.number().min(0).max(1),
  verifiedAt: instant.nullable(),
  expiresAt: instant.nullable(),
  supersededBy: count.nullable(),
  hasSource: z.boolean(),
  observed: z.string().max(8000).optional(),
  check: label.optional(),
  dependencies: z.array(count).max(50).optional(),
});
const now = 1720000000000;
export const claims = defineLab({
  id: "audit_memory_claims",
  title: "Memory intelligence",
  group: "Knowledge",
  description:
    "Review claim conflicts per entity and stable key. Compare observed text, expiry, missing evidence and dependency freshness. No revision is written.",
  schema: z.object({
    asOf: instant,
    halfLifeDays: z.number().int().min(1).max(3650).default(90),
    facts: z.array(fact).max(250),
  }),
  example: {
    asOf: now,
    halfLifeDays: 90,
    facts: ["offline", "online", "main", "reserved", "v2"].map((value, i) => ({
      id: i + 1,
      revision: 2,
      entity: "West",
      key: ["tunnel", "tunnel", "gateway", "uplink", "config"][i],
      kind: i === 3 ? "preference" : "fact",
      value,
      confidence: 0.92,
      verifiedAt: now - i * 8640000000,
      hasSource: true,
      expiresAt: null,
      supersededBy: null,
    })),
  },
  analyze({ asOf, halfLifeDays, facts }) {
    const indexed = new Map(facts.map((f) => [f.id, f]));
    const current = (f: (typeof facts)[number]) =>
      f.supersededBy === null && (f.expiresAt === null || f.expiresAt > asOf);
    const results = facts.map((f) => {
      const policy = f.kind === "preference" || f.kind === "constraint";
      const age = f.verifiedAt === null ? null : Math.max(0, (asOf - f.verifiedAt) / 86400000);
      const conflict = f.key
        ? facts
            .filter(
              (g) =>
                current(g) &&
                g.entity === f.entity &&
                g.key === f.key &&
                g.value.trim() !== f.value.trim(),
            )
            .map((g) => g.id)
        : [];
      const stale = (f.dependencies ?? []).filter((id) => {
        const d = indexed.get(id);
        return (
          !d ||
          !current(d) ||
          d.verifiedAt === null ||
          d.verifiedAt < asOf - halfLifeDays * 86400000
        );
      });
      const state =
        f.supersededBy !== null
          ? "Superseded"
          : policy
            ? "User policy"
            : !current(f)
              ? "Expired"
              : f.observed !== undefined && f.observed.trim() !== f.value.trim()
                ? "Changed"
                : conflict.length
                  ? "Conflicting"
                  : stale.length
                    ? "Stale dependency"
                    : !f.hasSource
                      ? "Missing evidence"
                      : age === null || age >= halfLifeDays || f.verifiedAt! > asOf
                        ? "Recheck"
                        : "Current";
      return {
        id: f.id,
        entity: f.entity,
        key: f.key,
        revision: f.revision,
        state,
        conflict,
        stale,
        check: f.check,
        weight: round(f.confidence * (policy || age === null ? 1 : 2 ** (-age / halfLifeDays))),
        suggestion:
          state === "Changed" ? `Review observed value against revision ${f.revision}` : undefined,
      };
    });
    const totals = groups(results, (r) => r.state);
    return {
      title: `${results.length} claims · ${
        results.filter((r) => r.state === "Changed" || r.state === "Conflicting").length
      } discrepancies`,
      note: "Exact keyed comparisons within the loaded records. Half-life affects review priority only. User preferences and constraints keep their weight.",
      columns: ["Entity", "Key", "ID", "Revision", "Review", "Weight", "Conflicts", "Check"],
      rows: results.map((r) => [
        r.entity,
        r.key,
        r.id,
        r.revision,
        r.state,
        r.weight,
        r.conflict.join(", ") || null,
        r.check ?? null,
      ]),
      chart: bars(
        totals.map((t) => t[0]),
        totals.map((t) => t[1].length),
        "claims",
        "Review",
      ),
      details: results,
    };
  },
});
