import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { rowId, resolveSingleRowId } from "./_row-operation";

type Dot1xPath = "/interface dot1x server" | "/interface dot1x client";

export const dot1xId = z
  .string()
  .trim()
  .min(1)
  .refine((v) => !v.startsWith("*") || rowId.safeParse(v).success)
  .describe("Exact interface name or stable RouterOS .id");
export function resolveDot1x(path: Dot1xPath, target: string, ctx: ToolContext) {
  const id = target.startsWith("*");
  return resolveSingleRowId(
    path,
    "interface",
    id ? undefined : target,
    id ? target : undefined,
    ctx,
  );
}

export async function checkDot1x(path: Dot1xPath, id: string, check: string, ctx: ToolContext) {
  const cmd = new Cmd(`${path} print count-only where`).set(".id", id).raw(check);
  const count = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  if (count.trim() !== "1")
    return "Error: 802.1X change unconfirmed. Inspect the original ID before retrying.";
}

export async function removeDot1x(path: Dot1xPath, target: string, ctx: ToolContext) {
  const role = path === "/interface dot1x server" ? "server" : "client";
  const id = await resolveDot1x(path, target, ctx);
  if (!id) return `Error: 802.1X ${role} not found or ambiguous. Refresh the listing.`;
  const cmd = new Cmd(`${path} remove`).set("numbers", id);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result)) return `Failed to remove dot1x ${role}: ${result}`;
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
    return "Error: 802.1X removal unconfirmed. Inspect the original ID before retrying.";
  return `Dot1x ${role} '${target}' removed successfully.`;
}
