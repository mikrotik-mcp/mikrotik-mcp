/** Back to Home VPN users and file shares on RouterOS v7. */
import { resolveSingleRowId, rowId } from "./_row-operation";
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
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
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
        v.slice(0, 4) >= "1970" &&
        v.slice(0, 4) <= "2106" &&
        z.iso.date().safeParse(v.slice(0, 10)).success &&
        z.iso.time({ precision: 0 }).safeParse(v.slice(11)).success
      );
    const seconds = exactRouterOSDurationSeconds(v);
    return seconds !== null && seconds > 0 && seconds < 0xffffffff && Number.isSafeInteger(seconds);
  }, "Use a finite positive interval or YYYY-MM-DD HH:MM:SS in router time.")
  .describe(
    "Positive whole-second interval such as 1h30m, or YYYY-MM-DD HH:MM:SS in router time. Expiry must precede the RouterOS 2106 limit.",
  );
// CHR 7.25.3 adds a literal date to the current epoch. Compute the interval on the router.
function appendExpiry(cmd: Cmd, expires?: string) {
  return expires?.includes(" ") ? cmd.raw("expires=$bthTTL") : cmd.opt("expires", expires);
}
function withExpiry(cmd: Cmd, expires?: string) {
  if (!expires || expires === "never") return cmd;
  const time = `[:totime ${quoted(expires)}]`;
  const ttl = expires.includes(" ")
    ? `(${time} - [:totime ([/system clock get date]." ".[/system clock get time])])`
    : time;
  // 0xffffffff is the RouterOS "never" sentinel.
  return new Cmd(`:local bthTTL ${ttl};`)
    .raw(
      ':if (($bthTTL <= 0s) || (($bthTTL + [:timestamp]) >= 4294967295s)) do={ :put "expired" } else={',
    )
    .raw(cmd.build())
    .raw("}");
}
function expiryMatches(path: string, id: string, date: string) {
  const get = new Cmd(`${path} get`).set("number", id).set("value-name", "expires");
  return `([${get.build()}] = ${quoted(date)})`;
}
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
  .union([fileExpiry, z.literal("never")])
  .describe(
    "Creation only. Supply a positive whole-second interval, a router-local date and time, or never.",
  );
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
    if (result === "expired")
      return "Error: Supply a future expiry in router time before the RouterOS 2106 limit.";
    if (!result || rowId.safeParse(result).success) return result;
  } catch {
    // The failed command can contain the client private key.
  }
  return "Error: Failed to confirm Back to Home write. Inspect the user list before retrying.";
}
const fileInputs = {
  action: z.enum(["add", "set", "remove"]),
  id: rowId.optional(),
  path: sharePath.optional(),
  allow_uploads: z.boolean().optional(),
  disabled: z.boolean().optional(),
  comment: z.string().optional(),
  expires: fileExpiry.optional(),
  copy_from: rowId
    .optional()
    .describe(
      "Copy a share by stable ID with disabled=true, a path and fresh expiry. Uploads default to false. Verify the new link before enabling.",
    ),
  confirm: z.boolean().describe("Set true after reviewing the target and impact"),
};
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
      allow_lan: z
        .boolean()
        .default(false)
        .describe("Allow access to the local network. Off by default."),
      copy_from: rowId
        .optional()
        .describe(
          "Copy DNS, allowed addresses and comment from this user ID. Supply a new name, disabled=true and an explicit expiry. RouterOS generates new keys by default. LAN and file access are never inherited.",
        ),
      expires: expiry.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      ...userOptions.schema,
    },
    async handler(a, ctx) {
      if (a.file_access && a.file_access !== "disabled" && !a.file_access_path)
        return "Error: Supply file_access_path for file access.";
      if (a.copy_from) {
        if (!a.disabled || !a.expires)
          return "Error: Supply disabled=true and an explicit expiry for a user copy.";
        const rows = await readUsers(ctx, new Cmd("where").set(".id", a.copy_from));
        const source = rows?.[0];
        if (
          !source ||
          rows?.length !== 1 ||
          source[".id"]?.toUpperCase() !== a.copy_from.toUpperCase()
        )
          return "Error: Source user missing or unreadable.";
        if (!a.name.trim() || !source.name || a.name === source.name)
          return "Error: Supply a new user name.";
        // Project only non-secret fields so the router generates independent credentials.
        const inherited = z
          .object({
            client_dns: userOptions.schema.client_dns,
            client_allowed_address: userOptions.schema.client_allowed_address,
          })
          .safeParse({
            client_dns: a.client_dns ?? (source["client-dns"] || undefined),
            client_allowed_address:
              a.client_allowed_address ?? (source["client-allowed-address"] || undefined),
          });
        if (!inherited.success) return "Error: Supply valid client DNS and allowed addresses.";
        a = {
          ...a,
          ...inherited.data,
          comment: a.comment ?? source.comment,
          file_access: a.file_access ?? "disabled",
        };
      }
      const cmd = new Cmd(`${menu} add`)
        .set("name", a.name)
        .bool("allow-lan", a.allow_lan)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      userOptions.append(appendExpiry(cmd, a.expires), a);
      const result = await writeUser(
        withExpiry(new Cmd(":put").raw(`[${cmd.build()}]`), a.expires),
        ctx,
      );
      if (result.startsWith("Error:")) return result;
      const id = rowId.safeParse(result);
      if (!id.success) return "Error: Back to Home creation unconfirmed. Verify the user list.";
      if (a.copy_from) {
        const get = new Cmd(`${menu} get`)
          .set("number", a.copy_from)
          .set("value-name", "public-key");
        const check = new Cmd(`${menu} print count-only where`)
          .set(".id", id.data)
          .raw("and disabled=yes and")
          .set("name", a.name)
          .raw("and")
          .bool("allow-lan", a.allow_lan)
          .raw("and")
          .set("file-access", a.file_access ?? "disabled")
          .raw(`and public-key~"." and public-key!=[${get.build()}]`);
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return "Error: Copy unconfirmed. Verify the disabled user and client keys before enabling.";
      }
      if (
        a.expires?.includes(" ") &&
        (
          await executeMikrotikCommand(
            `:put ${expiryMatches(menu, id.data, a.expires)}`,
            ctx,
          ).catch(() => "")
        ).trim() !== "true"
      )
        return "Error: User expiry unconfirmed. Review access before retrying.";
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
      expires: z
        .never({
          error: "RouterOS ignores expiry edits. Set expires when creating a replacement user.",
        })
        .optional()
        .describe(
          "Unsupported on existing users. RouterOS ignores expiry edits. Create a replacement user.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
      ...userOptions.schema,
    },
    async handler(a, ctx) {
      if (a.unset?.includes("expires") || a.expires !== undefined)
        return "Error: RouterOS ignores expiry changes on existing users. Create a replacement with the intended expiry.";
      if ((a.name === undefined) === (a.numbers === undefined))
        return "Error: Supply one name or numbers ID.";
      if (
        !userOptions.supplied(a) &&
        !a.unset?.length &&
        [a.new_name, a.allow_lan, a.comment, a.disabled].every((v) => v === undefined)
      )
        return "No updates specified.";
      const id = await resolveSingleRowId(menu, "name", a.name, a.numbers, ctx);
      if (!id) return "Error: Back to Home user not found or ambiguous. Supply one stable ID.";
      const cmd = new Cmd(`${menu} set`)
        .set("numbers", id)
        .opt("name", a.new_name)
        .bool("allow-lan", a.allow_lan)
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
      if (a.enabled) {
        cmd
          .raw(appendExpiry(new Cmd(`${fileMenu} set`).set("numbers", a.id), a.expires).build())
          .raw(";");
        if (a.expires?.includes(" "))
          cmd.raw(
            `:if (!${expiryMatches(fileMenu, a.id, a.expires)}) do={ :error "Share expiry mismatch" };`,
          );
      }
      cmd
        .raw(new Cmd(`${fileMenu} ${action}`).set("numbers", a.id).build())
        .raw('; :put "changed" } else={ :put "skipped" }');
      const result = (
        await executeMikrotikCommand(withExpiry(cmd, a.expires).build(), ctx).catch(() => "")
      ).trim();
      if (result === "expired")
        return "Error: Supply a future expiry in router time before the RouterOS 2106 limit.";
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
  defineTool({
    name: "manage_back_to_home_file",
    title: "Manage Back To Home file shares",
    annotations: DANGEROUS,
    description:
      "Manage a file share without returning URLs. Add requires a file path (optional leading slash) and finite expiry. Copies require disabled=true and get a new link. Use set_back_to_home_file_enabled for state changes.",
    inputSchema: fileInputs,
    async handler(input, ctx) {
      const a = z.object(fileInputs).parse(input);
      const { action, id, path, expires, copy_from: source } = a;
      const add = action === "add";
      if (!a.confirm) return "Error: Confirm this change.";
      if (add !== (id === undefined)) return "Error: Supply a stable ID only for set and remove.";
      if (source && (!add || !a.disabled))
        return "Error: Use copy_from only for add with disabled=true.";
      if (add && (!path || !expires))
        return `Error: Creation requires ${requiredBackToHomeFileInputs.join(", ")}.`;
      if (action === "set" && (a.disabled === false || a.allow_uploads || path) && !expires)
        return "Error: Supply a fresh expiry to change access.";
      const changed = [path, a.allow_uploads, a.disabled, a.comment, expires].some(
        (v) => v !== undefined,
      );
      if (action === "remove" && changed) return "Error: Removal does not accept field changes.";
      if (action === "set" && !changed) return "Error: Supply at least one change.";
      const check = (row: string) => new Cmd(`${fileMenu} print count-only where`).set(".id", row);
      const count = async (cmd: Cmd) =>
        (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
      if (source && (await count(check(source).raw("and !dynamic"))) !== "1")
        return "Error: Source share missing or dynamic.";
      if (id && (await count(check(id))) !== "1") return "Error: Expected one matching share.";
      const uploads = a.allow_uploads ?? (add ? false : undefined);
      const cmd = new Cmd(`${fileMenu} ${action}`)
        .opt("numbers", id)
        .opt("path", path)
        .bool("allow-uploads", uploads)
        .bool("disabled", a.disabled)
        .opt("comment", a.comment);
      appendExpiry(cmd, expires).opt("copy-from", source);
      const write = add ? new Cmd(":put").raw(`[${cmd.build()}]`) : cmd;
      const out = (
        await executeMikrotikCommand(withExpiry(write, expires).build(), ctx).catch(() => undefined)
      )?.trim();
      const error = "Error: Share change unconfirmed. Verify state before retrying.";
      if (out === "expired")
        return "Error: Supply a future expiry in router time before the RouterOS 2106 limit.";
      if (out === undefined || looksLikeError(out) || (!add && out)) return error;
      const row = id ?? out;
      if (!rowId.safeParse(row).success) return error;
      const verify = check(row);
      if (path) verify.raw("and").set("path", `/${path}`);
      if (uploads !== undefined) verify.raw("and").bool("allow-uploads", uploads);
      if (a.disabled !== undefined) verify.raw("and").bool("disabled", a.disabled);
      if (expires) verify.raw("and expires!=never");
      if (a.comment !== undefined) {
        if (a.comment === "") verify.raw('and (!comment or comment="")');
        else verify.raw("and").set("comment", a.comment);
      }
      if (source) {
        const get = new Cmd(`${fileMenu} get`).set("number", source).set("value-name", "key");
        verify.raw(`and key~"." and key!=[${get.build()}]`);
      }
      if ((await count(verify)) !== (action === "remove" ? "0" : "1")) return error;
      if (
        expires?.includes(" ") &&
        (await count(new Cmd(":put").raw(expiryMatches(fileMenu, row, expires)))) !== "true"
      )
        return "Error: Share expiry unconfirmed. Review access before retrying.";
      return `Back To Home share ${row}. Row ${action === "remove" ? "absence" : "presence"} verified.`;
    },
  }),
];
