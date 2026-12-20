import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolAccess } from "../core/context";
import { buildRecordsView } from "../core/routeros-parse";
import type { RegisterableTool } from "../core/registry";
import { redact, redactAuditText } from "../observability/event";
import { resolveTargets } from "../tools/rollout";

const column = z.string().trim().min(1).max(100);
export const fleetInput = z.strictObject({
  tool: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .max(120),
  targets: z.union([
    z.literal("all"),
    z.array(z.string().trim().min(1)).min(1).max(64),
    z.strictObject({ tags: z.array(column).min(1).max(12) }),
  ]),
  arguments: z.record(z.string(), z.unknown()).default({}),
  query: z
    .strictObject({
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
    })
    .optional(),
  jq_filter: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .optional()
    .describe(
      "Bounded jq pipeline, e.g. sort_by(.bytes | tonumber) | reverse | .[:10] | map(.address)",
    ),
});
type Request = z.infer<typeof fleetInput>;
type Row = Record<string, unknown>;

export function fleetEligible(tool: RegisterableTool) {
  return (
    tool.annotations.readOnlyHint === true &&
    !tool.noDevice &&
    !tool.dispatcher &&
    !tool.name.startsWith("veyr_")
  );
}

function numeric(value: unknown) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !String(value).trim() ||
    !Number.isFinite(Number(value))
  )
    throw new Error("Expected a numeric field without units.");
  return Number(value);
}

export function processRows(input: Row[], q: NonNullable<Request["query"]>) {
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

// Only linear or sorting stages over the current array. No environment, modules, recursion or output expansion.
const stage =
  /^(?:length|reverse|unique|add|\.\[:\d{1,4}\]|(?:sort_by|unique_by|group_by|map)\(\s*\.(?:[\w]+|\["[\w.-]+"\])(?:\s*\|\s*tonumber)?\s*\)|map\(select\(\.[\w]+\s*(?:==|!=|>=?|<=?)\s*(?:"[\w .:-]{0,80}"|-?\d+|true|false)\)\))$/;

function validateJq(filter: string) {
  const stages = filter.split(/\|(?!\s*tonumber\s*\))/).map((x) => x.trim());
  if (stages.length > 10 || stages.some((s) => !stage.test(s)))
    throw new Error(
      "Unsupported jq stage. Use sort_by, unique_by, group_by, map, reverse, slicing, length or add.",
    );
}
export async function filterJq(rows: Row[], filter: string) {
  validateJq(filter);
  const { first } = await import("jq-wasm");
  return first(rows, filter);
}

export async function project(result: CallToolResult, request: Request) {
  // Registry appends separate usage hints and call IDs after the tool payload.
  const text = redactAuditText(result.content.find((block) => block.type === "text")?.text ?? "");
  if (result.isError) throw new TypeError(text.slice(0, 800) || "Read failed");
  const data = redact(result.structuredContent) as CallToolResult["structuredContent"];
  if (!request.query && !request.jq_filter)
    return Array.isArray(data?.rows) && data.rows.length ? data.rows : text || data;
  let rows = data?.rows;
  if (!Array.isArray(rows)) {
    try {
      const decoded = JSON.parse(text);
      rows = Array.isArray(decoded) ? decoded : decoded.rows;
    } catch {
      rows = redact(buildRecordsView(request.tool, "", text, "").rows);
    }
  }
  if (
    !Array.isArray(rows) ||
    rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))
  )
    throw new Error("This tool did not return tabular data.");
  if (rows.length > 50000 || JSON.stringify(rows).length > 4_000_000)
    throw new Error("Narrow the source read before processing.");
  if (request.jq_filter) return filterJq(rows, request.jq_filter);
  return processRows(rows, request.query!);
}

export async function readFleet(request: Request, tools: ToolAccess, catalog: RegisterableTool[]) {
  const def = catalog.find((t) => t.name === request.tool);
  const shape = tools.shape(request.tool);
  if (!def || !fleetEligible(def) || !shape)
    throw new Error("Choose an available device READ tool.");
  if (request.jq_filter) validateJq(request.jq_filter);
  if (request.query?.aggregate && request.query.aggregate !== "count" && !request.query.field)
    throw new Error("Specify a numeric field for sum or avg.");
  if (request.query && request.jq_filter) throw new Error("Choose either query or jq_filter.");
  if ("device" in request.arguments) throw new Error("Use targets to select devices.");
  const selection = resolveTargets(request.targets === "all" ? { all: true } : request.targets);
  if (selection.error) throw new Error(selection.error);
  const devices = Array.from(new Set(selection.devices));
  if (!devices.length || devices.length > 64) throw new Error("Select 1–64 enabled routers.");
  const args = z.strictObject(shape as z.ZodRawShape).parse(request.arguments);
  const results = [];
  const max = Math.min(48000, Math.floor(240000 / devices.length));
  for (let i = 0; i < devices.length; i += 4) {
    const batch = devices.slice(i, i + 4);
    const settled = await Promise.allSettled(
      batch.map(async (device) => {
        const result = await tools.run(request.tool, { ...args, device });
        if (!result) throw new Error("Unavailable tool.");
        const value = await project(result, request);
        if (JSON.stringify(value ?? null).length > max)
          throw new Error("Result too large. Narrow the read or use query to reduce it.");
        return value;
      }),
    );
    results.push(
      ...settled.map((item, index) => ({
        device: batch[index],
        ...(item.status === "fulfilled"
          ? {
              ok: true,
              value: item.value,
            }
          : { ok: false, error: String(item.reason).slice(0, 800) }),
      })),
    );
  }
  return { tool: request.tool, results };
}
