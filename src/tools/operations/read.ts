import { z } from "zod";
import { Cmd, looksLikeError } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";
import type { ToolContext } from "../../core/context";
import { resolveDeviceName } from "../../core/runtime";
import { assertDeviceAccess } from "../../core/scoped-access";
export const label = z.string().trim().min(1).max(128);
export const ip = z.union([z.ipv4(), z.ipv6()]);
export const vlan = z.number().int().min(1).max(4094);
export const flag = (v: string | undefined) => v === "true" || v === "yes";
export const parts = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
export type Row = Record<string, string>;
export function scope(names: string[], tool: string, ctx: ToolContext) {
  const devices = names.map((n) => resolveDeviceName(n));
  assertDeviceAccess(devices, tool, "READ");
  return devices.map((device) => ({ ...ctx, device }));
}
// Only fixed paths, field names and predicates from this module's callers. Bound on-device before serialization.
export async function table(
  ctx: ToolContext,
  path: string,
  fields: string,
  match: Record<string, string> = {},
  limit = 128,
  condition?: string,
): Promise<Row[] | null> {
  const find = new Cmd(`${path} find`);
  let first = true;
  for (const [k, v] of Object.entries(match)) {
    find.raw(first ? "where" : "and").set(k, v);
    first = false;
  }
  if (condition) find.raw(first ? "where" : "and").raw(condition);
  const print = new Cmd(`${path} print as-value`)
    .set("proplist", `.id,${fields}`)
    .raw(path === "/routing route" ? "where .id in $ids" : "from=$ids")
    .build();
  const cmd = new Cmd(
    `:do { :local ids [${find.build()}]; :if ([:len $ids]>${
      limit
    }) do={ :put "overflow" } else={ :if ([:len $ids]=0) do={ :put "[]" } else={ :put [:serialize to=json options=json.no-string-conversion value=[${
      print
    }]] } } }`,
  ).build();
  try {
    const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 8000 });
    if (raw.length > 512000 || looksLikeError(raw)) return null;
    const rows = z.array(z.record(z.string(), z.unknown())).max(limit).parse(JSON.parse(raw));
    const allowed = new Set([".id", ...fields.split(",")]);
    return rows.map((row) =>
      Object.fromEntries(
        Object.entries(row)
          .filter(([k, v]) => allowed.has(k) && v != null)
          .map(([k, v]) => [
            k,
            Array.isArray(v)
              ? v.join(",")
              : typeof v === "string"
                ? v
                : typeof v === "number" || typeof v === "boolean"
                  ? String(v)
                  : "",
          ]),
      ),
    );
  } catch {
    return null;
  }
}
export const report = (ctx: ToolContext, data: object) =>
  JSON.stringify({ device: ctx.device, sampled_at: new Date().toISOString(), ...data });
