/** Back to Home VPN users and file shares on RouterOS v7. */
import { rowOperation, resolveSingleRowId, rowId } from "./_row-operation";
import { requiredBackToHomeFileInputs } from "../core/routeros-config-fields";
import { publicCloudStatus } from "./ip-cloud";
import { cliOptions } from "./_cli-options";
import { projectedRows } from "./_projected-rows";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import {
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  defineTool,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { routerOSDurationSeconds } from "../core/routeros-time";
import { unsetProperties } from "../core/schema";

const menu = "/ip cloud back-to-home-user";
const target = {
  name: z
    .string()
    .min(1)
    .optional()
    .describe("Exact name. Must be unique if used instead of numbers."),
  numbers: rowId.optional(),
};
const sharePath = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .overwrite((v) => v.replace(/^\//, ""))
  .max(255)
  .refine((v) => !/[\\\r\n\0]/.test(v))
  .refine((v) => !v.split("/").some((part) => !part || part === "." || part === ".."));
const fileMenu = "/ip cloud back-to-home-file";
const fileExpiry = z
  .string()
  .max(48)
  .refine((v) => {
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v))
      return (
        z.iso.date().safeParse(v.slice(0, 10)).success &&
        z.iso.time({ precision: 0 }).safeParse(v.slice(11)).success
      );
    const seconds = routerOSDurationSeconds(v);
    return seconds !== null && seconds > 0 && Number.isSafeInteger(seconds);
  }, "Use a finite positive interval or YYYY-MM-DD HH:MM:SS in router time.")
  .describe("Finite interval such as 1h30m, or YYYY-MM-DD HH:MM:SS in router time.");
const key = z.string().regex(/^[A-Za-z0-9+/]{43}=$/);
const address = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);
const userOptions = cliOptions({
  "client-dns": address,
  "client-allowed-address": z
    .string()
    .refine((value) => value.split(",").every((part) => address.safeParse(part).success)),
  "public-key": key,
  "private-key": key.describe("Optional client key. Omit for RouterOS generation. Never returned."),
  "file-access": z.enum(["disabled", "read-only", "full"]),
  "file-access-path": sharePath,
});
const expiry = z
  .string()
  .trim()
  .min(1)
  .describe("RouterOS interval, absolute date and time, or never");
const fields = [
  ".id",
  "name",
  "allow-lan",
  "disabled",
  "active",
  "expires",
  "client-address",
  "client-allowed-address",
  "client-dns",
  "file-access",
  "file-access-path",
  "comment",
];
async function readUsers(ctx: ToolContext, where?: Cmd) {
  return projectedRows(new Cmd(`${menu} print`), fields, ctx, where);
}
function renderUsers(rows: Record<string, string>[]) {
  return rows
    .map((row) =>
      Object.entries(row)
        .map(([k, v]) => `${k}=${v}`)
        .join(";"),
    )
    .join("\n");
}
async function verifyUser(ctx: ToolContext, id: string, change: string) {
  const rows = await readUsers(ctx, new Cmd("where").set(".id", id));
  if (rows?.length !== 1 || rows[0]?.[".id"]?.toUpperCase() !== id.toUpperCase())
    return "Error: Back to Home change unconfirmed. Verify the user list before retrying.";
  return `Back to Home user ${change} successfully:\n\n${renderUsers(rows)}`;
}
async function writeUser(cmd: Cmd, ctx: ToolContext) {
  try {
    const result = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
    if (/back-to-home vpn not enabled/i.test(result)) return "Error: Back-to-Home VPN not enabled.";
    if (!result || rowId.safeParse(result).success) return result;
  } catch {
    // The failed command can contain the client private key.
  }
  return "Error: Failed to confirm Back to Home write. Inspect the user list before retrying.";
}
const vpnMode = z.enum(["enabled", "revoked-and-disabled"]);
export const backToHomeTools: ToolModule = [
  defineTool({
    name: "set_back_to_home_vpn",
    title: "Change Back To Home VPN state",
    annotations: DANGEROUS,
    description:
      "Enable Back To Home or revoke and disable it. Revocation removes the VPN interface and peer access and can disconnect management sessions. Review affected users and ensure independent access. Omit confirm_mode to preview locally.",
    inputSchema: { back_to_home_vpn: vpnMode, confirm_mode: vpnMode.optional() },
    async handler(a, ctx) {
      const mode = vpnMode.parse(a.back_to_home_vpn);
      if (!a.confirm_mode)
        return `Preview only. Confirm ${mode} after reviewing VPN access and DDNS. Revocation removes the VPN interface and peers.`;
      if (a.confirm_mode !== mode) return "Error: Confirm the exact VPN mode.";
      const cmd = new Cmd("/ip cloud set").set("back-to-home-vpn", mode);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: RouterOS rejected the VPN change.";
      const state = await executeMikrotikCommand(":put [/ip cloud get back-to-home-vpn]", ctx);
      return state.trim() === mode
        ? `Back To Home VPN mode verified as ${mode}.`
        : "Error: VPN state unconfirmed. Inspect IP Cloud before retrying.";
    },
  }),
  defineTool({
    name: "list_back_to_home_users",
    title: "List Back to Home VPN Users",
    annotations: READ,
    description:
      "List public Back To Home fields and stable IDs, with optional IP Cloud status. Names may repeat. Private keys and file access tokens are excluded.",
    inputSchema: {
      name_filter: z.string().optional().describe("Username regular expression"),
      include_vpn_status: z.boolean().default(true),
    },
    async handler(a, ctx) {
      const rows = await readUsers(
        ctx,
        a.name_filter ? new Cmd("where").raw(`name~${quoted(a.name_filter)}`) : undefined,
      );
      if (!rows) return "Error: Could not read Back to Home users. Check device support.";
      const users = rows.length
        ? `BACK TO HOME USERS:\n\n${renderUsers(rows)}`
        : "No Back to Home users found.";
      if (!a.include_vpn_status) return users;
      return `BACK TO HOME VPN (IP CLOUD):\n\n${await publicCloudStatus(ctx)}\n\n${users}`;
    },
  }),
  defineTool({
    name: "add_back_to_home_user",
    title: "Add Back to Home VPN User",
    annotations: WRITE,
    description:
      "Add a Back To Home VPN user. File access requires a relative directory. Review LAN access, expiry and client routes. Returns the new row without credentials.",
    inputSchema: {
      name: z.string().min(1),
      allow_lan: z.boolean().default(true),
      expires: expiry.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      ...userOptions.schema,
    },
    async handler(a, ctx) {
      if (a.file_access && a.file_access !== "disabled" && !a.file_access_path)
        return "Error: Supply file_access_path for file access.";
      const cmd = new Cmd(`${menu} add`)
        .set("name", a.name)
        .bool("allow-lan", a.allow_lan)
        .opt("expires", a.expires)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      userOptions.append(cmd, a);
      const result = await writeUser(new Cmd(":put").raw(`[${cmd.build()}]`), ctx);
      if (result.startsWith("Error:")) return result;
      const id = rowId.safeParse(result);
      if (!id.success) return "Error: Back to Home creation unconfirmed. Verify the user list.";
      return verifyUser(ctx, id.data, "added");
    },
  }),
  defineTool({
    name: "update_back_to_home_user",
    title: "Update Back to Home VPN User",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Edit one Back To Home user by stable numbers ID or unique name. Use list_back_to_home_users first. Changing routes, keys or file permissions affects access.",
    inputSchema: {
      ...target,
      new_name: z.string().min(1).optional(),
      allow_lan: z.boolean().optional(),
      expires: expiry.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
      ...userOptions.schema,
    },
    async handler(a, ctx) {
      if ((a.name === undefined) === (a.numbers === undefined))
        return "Error: Supply one name or numbers ID.";
      if (
        !userOptions.supplied(a) &&
        !a.unset?.length &&
        [a.new_name, a.allow_lan, a.expires, a.comment, a.disabled].every((v) => v === undefined)
      )
        return "No updates specified.";
      const id = await resolveSingleRowId(menu, "name", a.name, a.numbers, ctx);
      if (!id) return "Error: Back to Home user not found or ambiguous. Supply one stable ID.";
      const cmd = new Cmd(`${menu} set`)
        .set("numbers", id)
        .opt("name", a.new_name)
        .bool("allow-lan", a.allow_lan)
        .opt("expires", a.expires)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const result = await writeUser(userOptions.append(cmd, a).unset(a.unset), ctx);
      if (result.startsWith("Error:")) return result;
      return verifyUser(ctx, id, "updated");
    },
  }),
  defineTool({
    name: "remove_back_to_home_user",
    title: "Remove Back to Home VPN User",
    annotations: DESTRUCTIVE,
    description: "Revoke and remove one Back To Home user by stable numbers ID or unique name.",
    inputSchema: target,
    async handler(a, ctx) {
      if ((a.name === undefined) === (a.numbers === undefined))
        return "Error: Supply one name or numbers ID.";
      const id = await resolveSingleRowId(menu, "name", a.name, a.numbers, ctx);
      if (!id) return "Error: Back to Home user not found or ambiguous. Supply one stable ID.";
      const result = await writeUser(new Cmd(`${menu} remove`).set("numbers", id), ctx);
      if (result.startsWith("Error:")) return result;
      const verify = new Cmd(`${menu} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(verify.build(), ctx)).trim() !== "0")
        return "Error: Could not verify Back to Home user removal.";
      return `Back to Home user ${id} removed successfully.`;
    },
  }),
  defineTool({
    name: "set_back_to_home_file_enabled",
    title: "Enable or Disable One Back To Home File Share",
    annotations: DANGEROUS,
    description:
      "Use read_routeros_table with /ip/cloud/back-to-home-file to check the ID and path. Enabling restores access for holders of the original link. Confirm upload permission and supply a fresh finite expiry. Omit confirm_target to preview locally. Links are never returned.",
    inputSchema: {
      id: rowId,
      path: sharePath,
      enabled: z.boolean(),
      expected_allow_uploads: z
        .boolean()
        .optional()
        .describe(
          "Required for enabling. Must match the existing share. Does not change permissions.",
        ),
      expires: fileExpiry.optional(),
      confirm_target: z.string().optional().describe("Repeat the exact target from the preview."),
    },
    async handler(a, ctx) {
      if (a.enabled && (!a.expires || a.expected_allow_uploads === undefined))
        return "Error: Supply expires and expected_allow_uploads to enable the share.";
      if (!a.enabled && (a.expires !== undefined || a.expected_allow_uploads !== undefined))
        return "Error: Disable accepts only a share ID and path.";
      const action = a.enabled ? "enable" : "disable";
      const path = `/${a.path}`;
      const confirmation = JSON.stringify([
        ctx.device ?? "default",
        action,
        a.id,
        path,
        ...(a.enabled ? [a.expected_allow_uploads, a.expires] : []),
      ]);
      if (a.confirm_target === undefined)
        return `Preview only. Supply confirm_target: ${confirmation}`;
      if (a.confirm_target !== confirmation) return "Error: Confirm the exact file share change.";
      const count = (disabled: boolean) => {
        const check = new Cmd(`${fileMenu} find where`)
          .set(".id", a.id)
          .raw("and")
          .set("path", path)
          .raw("and")
          .bool("disabled", disabled);
        if (a.enabled) check.raw("and").bool("allow-uploads", a.expected_allow_uploads);
        return `[:len [${check.build()}]]`;
      };
      // Inline print count-only echoes an extra line on CHR. Count find results silently.
      const cmd = new Cmd(`:if (${count(a.enabled)} = 1) do={`);
      if (a.enabled)
        cmd
          .raw(new Cmd(`${fileMenu} set`).set("numbers", a.id).set("expires", a.expires!).build())
          .raw(";");
      cmd
        .raw(new Cmd(`${fileMenu} ${action}`).set("numbers", a.id).build())
        .raw('; :put "changed" } else={ :put "skipped" }');
      const result = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      if (result === "skipped")
        return "Skipped. Share missing, already in requested state or details changed. Refresh the share list.";
      if (
        result !== "changed" ||
        (await executeMikrotikCommand(`:put ${count(!a.enabled)}`, ctx)).trim() !== "1"
      )
        return "Error: Share state unconfirmed. Refresh the share list before retrying.";
      return `Share ${a.id} ${action}d. State verified.`;
    },
  }),
  rowOperation({
    name: "manage_back_to_home_file",
    title: "Manage back to home file",
    path: fileMenu,
    operation: "manage",
    description:
      "Manage a file share without returning URLs. Add requires a file path (optional leading slash) and finite expiry. Use set_back_to_home_file_enabled for state changes. Uploads default off. Never share credentials or backups. Confirm only after reviewing the path and access.",
    fields: {
      path: sharePath.optional(),
      allow_uploads: z.boolean().optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
      expires: fileExpiry.optional(),
    },
    required: requiredBackToHomeFileInputs,
    validate: (a, op) => {
      if (op === "add") a.allow_uploads ??= false;
      if (op === "set" && (a.disabled === false || a.allow_uploads || a.path) && !a.expires)
        return "Supply a fresh expiry to change access.";
    },
  }),
];
