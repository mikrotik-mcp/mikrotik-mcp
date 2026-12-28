import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, quoted } from "../core/routeros";
import { addressInterval } from "../core/address-interval";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { addSelectors, addWithDetails } from "./_create-rule";

export const listEntryFields = {
  list: z.string().min(1).describe("Address-list name"),
  address: z
    .string()
    .min(1)
    .describe("Address, prefix or DNS name. For an IPv4 range supply both full addresses."),
  timeout: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Expiry from 1s through 35w3d13h13m56s, e.g. 1d00:00:00. Use 0s to clear an inherited expiry.",
    ),
  dynamic: z
    .boolean()
    .optional()
    .describe("Keep in memory only, even without an expiry. Dynamic entries cannot be disabled."),
  comment: z.string().optional(),
  disabled: z.boolean().optional(),
  copy_from: addSelectors.copy_from,
};

async function listSeconds(ctx: ToolContext, value: unknown) {
  const text = String(value);
  if (/^\d+$/.test(text)) return Number(text);
  // RouterOS accepts H:M and H:M:S with unpadded components.
  const clock = /^((?:\d+w)?(?:\d+d)?\d{1,3}):(\d{1,2})(?::(\d{1,2})(\.\d+)?)?$/.exec(text);
  if (clock)
    return exactRouterOSDurationSeconds(
      `${clock[1]}:${clock[2].padStart(2, "0")}:${(clock[3] ?? "0").padStart(2, "0")}${clock[4] ?? ""}`,
    );
  if (/^\d+ms$/.test(text)) return Number(text.slice(0, -2)) / 1000;
  const parsed = exactRouterOSDurationSeconds(text);
  if (parsed !== null) return parsed;
  // RouterOS also accepts mixed and fractional units such as 1m500ms and 1:3.5.
  if (!/^[0-9][0-9wdhms.:]{0,62}$/.test(text)) return null;
  const query = new Cmd(":put [:tonsec [:totime").raw(quoted(text)).raw("]]");
  const ns = (await executeMikrotikCommand(query.build(), ctx).catch(() => "")).trim();
  return /^\d+$/.test(ns) ? Number(ns) / 1e9 : null;
}

export async function listEntryError(
  ctx: ToolContext,
  path: string,
  fields: Record<string, string | number | boolean | undefined>,
  id?: string,
) {
  const { dynamic, timeout, disabled, address, list } = fields;
  if (list !== undefined && !String(list).trim())
    return "Error: Supply a nonempty address list name.";
  if (address !== undefined) {
    const value = String(address);
    const family = path.startsWith("/ipv6") ? 6 : 4;
    // A malformed numeric range can silently become an unrelated DNS name.
    const host =
      !/^[\d.-]+$/.test(value) && z.hostname().safeParse(value.replace(/\.$/, "")).success;
    if (
      !host &&
      (value.includes("%") ||
        (family === 6 && value.includes("-")) ||
        !addressInterval(value, family))
    )
      return `Error: Supply an IPv${family} address, prefix or DNS name. Only IPv4 supports ranges with two full addresses.`;
  }
  // 7.25.3 silently turns a subsecond timeout into a permanent entry.
  const seconds = timeout === undefined ? 0 : await listSeconds(ctx, timeout);
  if (
    seconds === null ||
    (seconds === 0 && /[1-9]/.test(String(timeout))) ||
    (seconds !== 0 && (seconds < 1 || seconds > 21474836))
  )
    return "Error: Supply timeout=0s for no expiry or a duration from 1s to 35w3d13h13m56s.";
  const timed = seconds > 0;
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

export function listResetCheck(
  path: string,
  id: string,
  fields: Record<string, string | number | boolean>,
) {
  const timed = fields.timeout !== undefined && /[1-9]/.test(String(fields.timeout));
  const check = new Cmd(`${path} print count-only where`)
    .set(".id", id)
    .raw("and")
    .set("list", fields.list)
    .raw("and")
    .set("address", fields.address)
    .raw("and")
    .bool("disabled", fields.disabled === true)
    .raw("and")
    .bool("dynamic", fields.dynamic === true || timed)
    .raw(timed ? "and timeout>0s" : "and !timeout");
  if (fields.comment !== undefined) check.raw("and").set("comment", fields.comment);
  return check.build();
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
  const error = await listEntryError(ctx, path, { ...a, dynamic }, a.copy_from);
  if (error) return error;
  const cmd = new Cmd(`${path} add`)
    .set("list", a.list)
    .set("address", a.address)
    .opt("timeout", a.timeout)
    .opt("comment", a.comment)
    .bool("dynamic", dynamic)
    .bool("disabled", a.disabled)
    .opt("copy-from", a.copy_from);
  const label = path.startsWith("/ipv6") ? "IPv6 address-list entry" : "Address-list entry";
  return addWithDetails(path, cmd, label, ctx);
}
