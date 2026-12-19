import { getConfig } from "../../core/runtime";
import { Cmd } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";
import type { ToolContext } from "../../core/context";
import { doctor } from "../doctor";
export function inspectScripts(rows: Record<string, unknown>[]) {
  if (rows.length > 250) throw new Error("Script list exceeds review limit");
  return rows.map(({ name, source, policy }, i) => {
    const title = typeof name === "string" && name.trim() ? name.slice(0, 120) : `Script ${i + 1}`;
    if (typeof source !== "string" || !source.trim() || source.length > 32768)
      return { name: title, lines: null, issues: ["Source unavailable or over 32 KB"] };
    const permissions = (
      Array.isArray(policy)
        ? policy.filter((entry): entry is string => typeof entry === "string")
        : typeof policy === "string"
          ? policy.split(",")
          : []
    )
      .map((v) => v.trim())
      .filter(Boolean);
    const result = doctor.run({ script: source, permissions });
    return {
      name: title,
      lines: source.split(/\r?\n/).length,
      issues: result.rows.map(([line, category]) => `L${String(line)} · ${String(category)}`),
    };
  });
}
export async function inspectRouter(ctx: ToolContext) {
  if (getConfig().dashboard.terminal === false) throw new Error("Dashboard scripting disabled");
  const cmd = new Cmd("/system script print")
    .raw("as-value proplist=name,policy,source")
    .jsonResult(true);
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 });
  if (raw.length > 512000) throw new Error("Review limit exceeded");
  const scripts = JSON.parse(raw);
  if (!Array.isArray(scripts)) throw new TypeError("Incomplete script list");
  return { inspections: inspectScripts(scripts) };
}
