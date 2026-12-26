import { looksLikeError } from "../../core/routeros";
import { parseKeyValues } from "../../core/routeros-parse";
import { executeMikrotikCommand } from "../../core/connector";
import type { ToolContext } from "../../core/context";
export async function settings(ctx: ToolContext, cmd: string, fields: string[]) {
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 6000 }).catch(() => "");
  if (looksLikeError(raw)) return null;
  const rows = Object.entries(parseKeyValues(raw)).filter(([key]) => fields.includes(key));
  return rows.length ? Object.fromEntries(rows) : null;
}
