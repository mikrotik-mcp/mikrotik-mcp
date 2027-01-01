import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { commandRejection, looksLikeError } from "../core/routeros";
import type { Cmd } from "../core/routeros";
import { legacyProjection, legacyRows } from "../core/routeros-v6";

// Length-prefixed values work on v6 and v7, including singleton menus without proplist.
export async function projectedRecords(
  read: Cmd,
  fields: string[],
  ctx: ToolContext,
  singleton = false,
) {
  const select = legacyProjection(fields);
  const command = singleton
    ? `:local row [${read.build()}]; ${select}`
    : `:foreach row in=[${read.build()}] do={ ${select} }`;
  try {
    const raw = await executeMikrotikCommand(command, ctx);
    return legacyRows(raw, fields);
  } catch {
    // Do not surface malformed rows, command echoes or transport exceptions.
    return undefined;
  }
}

export async function projectedText(
  read: Cmd,
  fields: string[],
  ctx: ToolContext,
  singleton = false,
) {
  const rows = await projectedRecords(read, fields, ctx, singleton);
  return rows?.map((row) => fields.map((k) => `${k}=${row[k]}`).join(";")).join("\n");
}

// RouterOS can add implicit properties (including .id) even with proplist.
export async function projectedRows(cmd: Cmd, fields: string[], ctx: ToolContext, where?: Cmd) {
  const result = await projectedRowsResult(cmd, fields, ctx, where);
  return Array.isArray(result) ? result : undefined;
}

// Keep device output and transport exception text out of user-facing diagnostics.
export async function projectedRowsResult(
  cmd: Cmd,
  fields: string[],
  ctx: ToolContext,
  where?: Cmd,
) {
  let raw: string;
  try {
    raw = await executeMikrotikCommand(
      cmd
        .raw("as-value")
        .set("proplist", fields.filter((k) => k !== ".id").join(","))
        .raw(where?.build())
        .jsonResult(true),
      ctx,
      { maxMs: 10000 },
    );
  } catch (error) {
    const reply = commandRejection(error);
    if (!reply) return "transport";
    return /^input does not match any value of value-name/i.test(reply.trim())
      ? "unsupported-field"
      : "rejected";
  }
  if (/^input does not match any value of value-name/i.test(raw.trim())) return "unsupported-field";
  if (looksLikeError(raw) && !/^\s*[[{]/.test(raw)) return "rejected";
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null) return [];
    const rows: Record<string, string>[] = [];
    for (const row of Array.isArray(value) ? value : [value]) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return "malformed";
      const selected: Record<string, string> = {};
      for (const key of fields) {
        const v: unknown = row[key];
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
          selected[key] = String(v);
        else if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number"))
          selected[key] = v.join(",");
      }
      if (!Object.keys(selected).length) return "malformed";
      rows.push(selected);
    }
    return rows;
  } catch {
    // Drop device output and exception text, which may contain unselected fields.
    return "malformed";
  }
}
