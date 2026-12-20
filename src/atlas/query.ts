import { z } from "zod";

export const column = z.string().trim().min(1).max(100);
export const querySchema = z.strictObject({
  where: z
    .array(
      z.strictObject({
        field: column,
        op: z.enum(["eq", "contains", "gt", "lt"]),
        value: z.string().max(200),
      }),
    )
    .max(12)
    .optional(),
  groupBy: column.optional(),
  aggregate: z.enum(["sum", "avg", "count"]).optional(),
  field: column.optional(),
  select: z.array(column).min(1).max(50).optional(),
  orderBy: column.optional(),
  direction: z.enum(["asc", "desc"]).default("desc"),
  limit: z.number().int().min(1).max(250).default(25),
});
export type Row = Record<string, unknown>;

function numeric(value: unknown) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !String(value).trim() ||
    !Number.isFinite(Number(value))
  )
    throw new Error("Expected a numeric field without units.");
  return Number(value);
}

export function processRows(input: Row[], q: z.infer<typeof querySchema>) {
  let rows = input.filter(
    (row) =>
      q.where?.every(({ field, op, value }) => {
        if (!Object.hasOwn(row, field)) return false;
        const v = row[field];
        if (op === "eq") return String(v) === value;
        if (op === "contains") return String(v).includes(value);
        return op === "gt" ? numeric(v) > numeric(value) : numeric(v) < numeric(value);
      }) ?? true,
  );
  if (q.groupBy && !q.aggregate) throw new Error("Choose an aggregate for grouped results.");
  if (q.aggregate) {
    const groups = new Map<unknown, { total: number; count: number }>();
    if (!q.groupBy) groups.set(null, { total: 0, count: 0 });
    for (const row of rows) {
      if (q.groupBy && !Object.hasOwn(row, q.groupBy)) throw new Error("Missing group field.");
      const key = q.groupBy ? row[q.groupBy] : null;
      const group = groups.get(key) ?? { total: 0, count: 0 };
      group.count++;
      if (q.aggregate !== "count") group.total += numeric(row[q.field ?? ""]);
      groups.set(key, group);
    }
    const op = q.aggregate;
    rows = Array.from(groups, ([group, { total, count }]) => ({
      ...(q.groupBy ? { group } : {}),
      [op]: op === "count" ? count : op === "sum" ? total : count ? total / count : null,
    }));
  }
  const by = q.orderBy;
  if (by) {
    const collator = new Intl.Collator("en", { numeric: true });
    rows.sort((a, b) => {
      const x = a[by],
        y = b[by];
      const delta = Number(x) - Number(y);
      return (
        (q.direction === "desc" ? -1 : 1) *
        (Number.isFinite(delta) ? delta : collator.compare(String(x), String(y)))
      );
    });
  }
  const select = q.select;
  return {
    matched: rows.length,
    rows: rows
      .slice(0, q.limit)
      .map((row) =>
        select
          ? Object.fromEntries(select.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]))
          : row,
      ),
  };
}
