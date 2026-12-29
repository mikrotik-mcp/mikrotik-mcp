import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { rowId } from "./_row-operation";

export const flowPath = "/ip traffic-flow target";
export const flowMenu = "/ip/traffic-flow/target";
export const flowAddress = z.union([z.ipv4(), z.ipv6()]).describe("A single IPv4 or IPv6 address.");

function automatic(value: unknown) {
  return (
    value === "0.0.0.0" ||
    (typeof value === "string" && /^[:0]+$/.test(value) && value.includes(":"))
  );
}

/** CHR only clears a source with the unspecified address of its current family. */
export async function flowSource(ctx: ToolContext, source: string, reference: unknown) {
  if (!automatic(source)) return source;
  if (reference === undefined) return "0.0.0.0";
  const id = rowId.safeParse(reference);
  if (!id.success) return;
  const get = new Cmd(`${flowPath} get`).set("number", id.data).set("value-name", "src-address");
  const current = (await executeMikrotikCommand(`:put [${get.build()}]`, ctx)).trim();
  if (flowAddress.safeParse(current).success) return current.includes(":") ? "::" : "0.0.0.0";
}

/** Compare the exact target ID, including template settings hidden by print as-value for older versions. */
export async function verifyFlowTarget(
  ctx: ToolContext,
  id: string,
  fields: Record<string, string | number | boolean | undefined>,
) {
  const check = new Cmd(`${flowPath} print count-only where`).set(".id", id);
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || key === "copy-from") continue;
    check.raw("and");
    if (typeof value === "boolean") check.bool(key, value);
    else check.set(key, key === "src-address" && automatic(value) ? "0.0.0.0" : value);
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Traffic Flow target unconfirmed. Verify the saved row before retrying.";
}
