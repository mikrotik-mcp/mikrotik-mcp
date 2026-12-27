import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { looksLikeError } from "../core/routeros";
import type { Cmd } from "../core/routeros";

// RouterOS can add implicit properties (including .id) even with proplist.
export async function projectedRows(cmd: Cmd, fields: string[], ctx: ToolContext, where?: Cmd) {
  try {
    const raw = await executeMikrotikCommand(
      cmd
        .raw("as-value")
        .set("proplist", fields.filter((k) => k !== ".id").join(","))
        .raw(where?.build())
        .jsonResult(true),
      ctx,
      { maxMs: 10000 },
    );
    if (looksLikeError(raw)) return;
    const value: unknown = JSON.parse(raw);
    if (value === null) return [];
    const rows: Record<string, string>[] = [];
    for (const row of Array.isArray(value) ? value : [value]) {
      if (!row || typeof row !== "object") return;
      const selected: Record<string, string> = {};
      for (const key of fields) {
        const v: unknown = row[key];
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
          selected[key] = String(v);
        else if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number"))
          selected[key] = v.join(",");
      }
      if (!Object.keys(selected).length) return;
      rows.push(selected);
    }
    return rows;
  } catch {
    // Drop device output and exception text, which may contain unselected fields.
    return undefined;
  }
}
