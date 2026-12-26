import { rowOperation } from "./_row-operation";
/** Back to Home VPN — `/ip cloud back-to-home-user` & `/ip cloud`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { unsetProperties } from "../core/schema";

export const backToHomeTools: ToolModule = [
  defineTool({
    name: "list_back_to_home_users",
    title: "List Back to Home VPN Users",
    annotations: READ,
    description:
      "Lists Back to Home (BTH) WireGuard VPN users configured on RouterOS v7 " +
      "(`/ip cloud back-to-home-user print detail`) along with `/ip cloud print` BTH status.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial username match"),
      include_vpn_status: z
        .boolean()
        .default(true)
        .describe("Also print `/ip cloud print` (includes back-to-home-vpn state)"),
    },
    async handler(a, ctx) {
      ctx.info("Listing Back to Home VPN users");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const users = await executeMikrotikCommand(
        `/ip cloud back-to-home-user print detail${whereClause(filters)}`,
        ctx,
      );
      if (!a.include_vpn_status) {
        return isEmpty(users) ? "No Back to Home users found." : `BACK TO HOME USERS:\n\n${users}`;
      }
      const vpn = await executeMikrotikCommand("/ip cloud print", ctx);
      return `BACK TO HOME VPN (IP CLOUD):\n\n${isEmpty(vpn) ? "(not enabled)" : vpn}\n\nBACK TO HOME USERS:\n\n${isEmpty(users) ? "(none)" : users}`;
    },
  }),

  defineTool({
    name: "add_back_to_home_user",
    title: "Add Back to Home VPN User",
    annotations: WRITE,
    description:
      "Creates a new Back to Home VPN user (`/ip cloud back-to-home-user add`) on RouterOS v7 " +
      "(requires `/ip cloud set back-to-home-vpn=enabled` on supported ARM/ARM64/Tile devices).",
    inputSchema: {
      name: z.string().describe("Username / device label"),
      allow_lan: z.boolean().default(true).describe("Allow access to LAN subnets"),
      expires: z.string().optional().describe("Optional expiry date/time"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding Back to Home user: name=${a.name}`);
      const cmd = new Cmd("/ip cloud back-to-home-user add")
        .set("name", a.name)
        .bool("allow-lan", a.allow_lan)
        .opt("expires", a.expires)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add Back to Home user: ${result}`;
      const details = await executeMikrotikCommand(
        `/ip cloud back-to-home-user print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Back to Home creation unconfirmed. Verify the user list.";
      return `Back to Home user added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_back_to_home_user",
    title: "Update Back to Home VPN User",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing Back to Home VPN user (`/ip cloud back-to-home-user set [find name=...]`). Supports `unset`.",
    inputSchema: {
      name: z.string(),
      new_name: z.string().optional(),
      allow_lan: z.boolean().optional(),
      expires: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating Back to Home user: name=${a.name}`);
      const base = `/ip cloud back-to-home-user set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .bool("allow-lan", a.allow_lan)
        .opt("expires", a.expires)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update Back to Home user: ${result}`;
      const details = await executeMikrotikCommand(
        `/ip cloud back-to-home-user print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      if (looksLikeError(details)) return "Error: Could not verify Back to Home user update.";
      return isEmpty(details)
        ? `Error: Back to Home user '${a.name}' not found.`
        : `Back to Home user updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_back_to_home_user",
    title: "Remove Back to Home VPN User",
    annotations: DESTRUCTIVE,
    description:
      "Revokes and removes a Back to Home VPN user (`/ip cloud back-to-home-user remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing Back to Home user: name=${a.name}`);
      const verify = new Cmd("/ip cloud back-to-home-user print count-only where")
        .set("name", a.name)
        .build();
      const count = await executeMikrotikCommand(verify, ctx);
      if (count.trim() === "0") return `Error: Back to Home user '${a.name}' not found.`;
      if (count.trim() !== "1") return "Error: Expected exactly one Back to Home user.";
      const result = await executeMikrotikCommand(
        `/ip cloud back-to-home-user remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove Back to Home user: ${result}`;
      if ((await executeMikrotikCommand(verify, ctx)).trim() !== "0")
        return "Error: Could not verify Back to Home user removal.";
      return `Back to Home user '${a.name}' removed successfully.`;
    },
  }),
  rowOperation({
    name: "manage_back_to_home_file",
    title: "Manage back to home file",
    path: "/ip cloud back-to-home-file",
    operation: "manage",
    description:
      "Manage a file share without returning URLs. Add requires a relative path and a finite expiry. Uploads default off. Never share credentials or backups. Confirm only after reviewing the path and access.",
    fields: {
      path: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .refine(
          (v) =>
            !v.startsWith("/") &&
            !v.split("/").some((part) => !part || part === ".." || part === "."),
        )
        .optional(),
      allow_uploads: z.boolean().optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
      expires: z
        .string()
        .regex(/^[1-9][0-9]{0,4}[smhdw]$/)
        .optional(),
    },
    required: ["path", "expires"],
    validate: (a, op) => {
      if (op === "add") a.allow_uploads ??= false;
      if (op === "set" && (a.disabled === false || a.allow_uploads || a.path) && !a.expires)
        return "Supply a fresh expiry to change access.";
    },
  }),
];
