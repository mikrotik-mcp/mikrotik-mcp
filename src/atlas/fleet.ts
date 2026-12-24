import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolAccess } from "../core/context";
import { buildRecordsView } from "../core/routeros-parse";
import type { RegisterableTool } from "../core/registry";
import { redact, redactAuditText } from "../observability/event";
import { resolveTargets } from "../tools/rollout";

import { column, processRows, querySchema } from "./query";
import type { Row } from "./query";
export { processRows };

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
  batchSize: z.number().int().min(1).max(4).optional(),
  stopOnFailure: z.boolean().optional(),
  arguments: z.record(z.string(), z.unknown()).default({}),
  query: querySchema.optional(),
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

export function fleetEligible(tool: RegisterableTool) {
  return (
    tool.annotations.readOnlyHint === true &&
    !tool.noDevice &&
    !tool.dispatcher &&
    !tool.name.startsWith("veyr_")
  );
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
  const size = request.batchSize ?? 4;
  for (let i = 0; i < devices.length; i += size) {
    const batch = devices.slice(i, i + size);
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
    if (request.stopOnFailure && settled.some((item) => item.status === "rejected")) {
      results.push(
        ...devices.slice(i + size).map((device) => ({
          device,
          ok: false,
          skipped: true,
          error: "Skipped after an earlier batch failed.",
        })),
      );
      break;
    }
  }
  return { tool: request.tool, results };
}
