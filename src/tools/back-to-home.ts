/** Back to Home VPN — `/interface back-to-home-vpn` & `/interface back-to-home-user`. */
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
      "(`/interface back-to-home-user print detail`) along with `/interface back-to-home-vpn` status.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial username match"),
      include_vpn_status: z
        .boolean()
        .default(true)
        .describe("Also print `/interface back-to-home-vpn print detail`"),
    },
    async handler(a, ctx) {
      ctx.info("Listing Back to Home VPN users");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const users = await executeMikrotikCommand(
        `/interface back-to-home-user print detail${whereClause(filters)}`,
        ctx,
      );
      if (!a.include_vpn_status) {
        return isEmpty(users) ? "No Back to Home users found." : `BACK TO HOME USERS:\n\n${users}`;
      }
      const vpn = await executeMikrotikCommand("/interface back-to-home-vpn print detail", ctx);
      return `BACK TO HOME VPN:\n\n${isEmpty(vpn) ? "(not enabled)" : vpn}\n\nBACK TO HOME USERS:\n\n${isEmpty(users) ? "(none)" : users}`;
    },
  }),

  defineTool({
    name: "add_back_to_home_user",
    title: "Add Back to Home VPN User",
    annotations: WRITE,
    description:
      "Creates a new Back to Home VPN user (`/interface back-to-home-user add`) on RouterOS v7 " +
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
      const cmd = new Cmd("/interface back-to-home-user add")
        .set("name", a.name)
        .bool("allow-lan", a.allow_lan)
        .opt("expires", a.expires)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add Back to Home user: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface back-to-home-user print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Back to Home user added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_back_to_home_user",
    title: "Update Back to Home VPN User",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing Back to Home VPN user (`/interface back-to-home-user set [find name=...]`). Supports `unset`.",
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
      const base = `/interface back-to-home-user set [find name=${quoted(a.name)}]`;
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
        `/interface back-to-home-user print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `Back to Home user '${a.name}' not found.`
        : `Back to Home user updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_back_to_home_user",
    title: "Remove Back to Home VPN User",
    annotations: DESTRUCTIVE,
    description:
      "Revokes and removes a Back to Home VPN user (`/interface back-to-home-user remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing Back to Home user: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface back-to-home-user print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Back to Home user '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface back-to-home-user remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove Back to Home user: ${result}`;
      return `Back to Home user '${a.name}' removed successfully.`;
    },
  }),
];
