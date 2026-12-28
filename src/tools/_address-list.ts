import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, extractCreatedId, looksLikeError, readBackUnavailable } from "../core/routeros";
import { addSelectors } from "./_create-rule";

export const listEntryFields = {
  list: z.string().min(1).describe("Address-list name"),
  address: z.string().min(1).describe("Address, subnet or DNS name to add"),
  timeout: z
    .string()
    .min(1)
    .optional()
    .describe("Expiry, e.g. 1d00:00:00. Use 0s to clear an inherited expiry."),
  dynamic: z
    .boolean()
    .optional()
    .describe("Keep in memory only, even without an expiry. Dynamic entries cannot be disabled."),
  comment: z.string().optional(),
  disabled: z.boolean().optional(),
  copy_from: addSelectors.copy_from,
};

export async function listLifetimeError(
  ctx: ToolContext,
  path: string,
  fields: Record<string, string | number | boolean | undefined>,
  id?: string,
) {
  const { dynamic, timeout, disabled } = fields;
  const timed = timeout !== undefined && !/^(?:0|0s|00:00:00)$/.test(String(timeout));
  if (disabled === true && (dynamic === true || timed))
    return "Error: RouterOS cannot disable a dynamic or expiring entry.";
  if (dynamic !== false) return;
  if (timed) return "Error: A positive timeout makes the entry dynamic.";
  // RouterOS silently ignores dynamic=no while a positive timeout is in effect.
  if (id && timeout === undefined) {
    const query = new Cmd(`${path} print count-only where`).set(".id", id).raw("and timeout>0s");
    if ((await executeMikrotikCommand(query.build(), ctx)).trim() !== "0")
      return "Error: Check the expiry and explicitly set timeout=0s to make a timed entry static.";
  }
}

export async function addListEntry(
  path: "/ip firewall address-list" | "/ipv6 firewall address-list",
  a: z.output<z.ZodObject<typeof listEntryFields>>,
  ctx: ToolContext,
) {
  let dynamic = a.dynamic;
  if (a.copy_from) {
    // CHR 7.25.3 inherits a timer but silently drops dynamic=yes on untimed copies.
    const get = new Cmd(`${path} get`).set("number", a.copy_from).set("value-name", "dynamic");
    const flag = (await executeMikrotikCommand(`:put [${get.build()}]`, ctx)).trim();
    if (!["true", "false", "yes", "no"].includes(flag))
      return "Error: Source unavailable. Refresh the address list.";
    dynamic ??= flag === "true" || flag === "yes" ? true : undefined;
  }
  const error = await listLifetimeError(ctx, path, { ...a, dynamic }, a.copy_from);
  if (error) return error;
  const cmd = new Cmd(`${path} add`)
    .set("list", a.list)
    .set("address", a.address)
    .opt("timeout", a.timeout)
    .opt("comment", a.comment)
    .bool("dynamic", dynamic)
    .bool("disabled", a.disabled)
    .opt("copy-from", a.copy_from);
  const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
  const label = path.startsWith("/ipv6") ? "IPv6 address-list entry" : "Address-list entry";
  if (looksLikeError(result)) return `Failed to add ${label}: ${result}`;
  const id = extractCreatedId(result);
  if (id) {
    const read = new Cmd(`${path} print detail show-ids where`).set(".id", id);
    const details = await executeMikrotikCommand(read.build(), ctx).catch(() => "");
    if (!readBackUnavailable(details) && details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1] === id)
      return `${label} added successfully:\n\n${details}`;
  }
  return `Error: ${label} creation unconfirmed. Inspect the list before retrying.`;
}
