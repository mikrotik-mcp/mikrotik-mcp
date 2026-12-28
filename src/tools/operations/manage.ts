import { z } from "zod";
import { Cmd, looksLikeError } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";
import type { ToolContext } from "../../core/context";
import { rowId } from "../_row-operation";
import { table } from "./read";
import type { Row } from "./read";
export const action = {
  action: z.enum(["add", "set", "remove"]),
  id: rowId.optional(),
  confirm: z
    .boolean()
    .default(false)
    .describe("Preview first. Confirm only after reviewing service impact and arranging rollback."),
};
type Change = { action: "add" | "set" | "remove"; id?: string; confirm: boolean };
export async function manage(
  ctx: ToolContext,
  path: string,
  change: Change,
  fields: Record<string, string | number | boolean | undefined>,
  projection: string,
  guard?: (row: Row | undefined) => Promise<string | undefined>,
  verify?: (row: Row) => boolean,
) {
  const { id, action: verb } = change;
  if ((verb === "add") !== (id === undefined))
    return "Error: Supply a stable ID for set or remove only.";
  const cmd = new Cmd(`${path} ${verb}`);
  if (id) cmd.set("numbers", id);
  const keys = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (verb === "remove") return "Error: Removal cannot also edit fields.";
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
    keys.push(key);
  }
  if (verb !== "remove" && !keys.length) return "Error: Supply at least one editable field.";
  const preview = { path, operation: verb, id, fields: keys };
  if (!change.confirm)
    return JSON.stringify({
      preview,
      applied: false,
      requires: "confirm=true after target and rollback review",
    });
  const before = id ? await table(ctx, path, projection, { ".id": id }, 1) : undefined;
  if (before === null)
    return "Error: Target table unavailable. Check package and hardware support.";
  if (
    id &&
    (!before || before.length !== 1 || before[0]?.[".id"]?.toUpperCase() !== id.toUpperCase())
  )
    return "Error: Missing or ambiguous target.";
  const error = await guard?.(before?.[0]);
  if (error) return `Error: ${error}`;
  const command = verb === "add" ? new Cmd(":put").raw(`[${cmd.build()}]`).build() : cmd.build();
  const result = (await executeMikrotikCommand(command, ctx)).trim();
  if (looksLikeError(result))
    return "Error: RouterOS rejected the change. Verify package and hardware support.";
  const target = id ?? result;
  if (!rowId.safeParse(target).success) return "Error: Change unverified. Refresh before retrying.";
  const after = await table(ctx, path, projection, { ".id": target }, 1);
  if (
    !after ||
    (verb === "remove"
      ? after.length !== 0
      : after.length !== 1 || after[0]?.[".id"]?.toUpperCase() !== target.toUpperCase())
  )
    return "Error: Change unverified. Refresh before retrying.";
  if (verify && (!after[0] || !verify(after[0])))
    return "Error: Saved settings unconfirmed. Verify the row before retrying.";
  return JSON.stringify({
    ...preview,
    id: target,
    applied: true,
    verified: verb === "remove" ? "absence" : "presence",
    before: before?.[0],
    after: after[0],
  });
}
