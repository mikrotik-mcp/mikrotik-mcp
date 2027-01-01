/** MAC server — `/tool mac-server` (MAC-Telnet, MAC-Winbox, MAC-ping). */
import { z } from "zod";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";
import { looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const allowedList = z
  .string()
  .min(1)
  .describe("Exact interface-list name, including built-in lists such as 'all' and 'none'.");
export function macAccessCommand(menu: string, name: string, operation: "set" | "reset") {
  // RouterOS silently expands a unique prefix. Bind the write to an exact interface-list ID.
  const find = new Cmd("/interface list find where").raw(`name=${quoted(name)}`).build();
  const set = new Cmd(`${menu} ${operation}`).raw("allowed-interface-list=[:pick $ids 0]").build();
  if (operation === "reset")
    return new Cmd(
      `:do { :local ids [${find}]; :if ([:len $ids]!=1) do={ :put "missing" } else={ ${set} } }`,
    ).build();
  return new Cmd(
    `:do { :local ids [${find}]; :if ([:len $ids]!=1) do={ :put "missing" } else={ ${set}; :if ([${menu} get allowed-interface-list]=${quoted(name)}) do={ :put "verified" } } }`,
  ).build();
}
async function setAllowedList(
  ctx: ToolContext,
  menu: "/tool mac-server" | "/tool mac-server mac-winbox",
  name: string,
) {
  const script = macAccessCommand(menu, name, "set");
  const result = (await executeMikrotikCommand(script, ctx)).trim();
  if (result === "missing") return "Error: No unique exact interface-list match. No change made.";
  if (result !== "verified")
    return "Error: MAC access change unconfirmed. Read the allowed interface list before retrying.";
  const service = menu === "/tool mac-server" ? "MAC server" : "MAC Winbox server";
  return `${service} updated successfully:\n\nallowed-interface-list: ${name}`;
}

export const macServerTools: ToolModule = [
  // ── MAC-Telnet server ───────────────────────────────────────────────────────
  defineTool({
    name: "get_mac_server",
    title: "Get MAC-Telnet Server Settings",
    annotations: READ,
    description:
      "Read MAC-Telnet server settings (`/tool mac-server`). Returns the current " +
      "`allowed-interface-list` controlling which interfaces accept inbound MAC-Telnet " +
      "connections — the Layer-2 terminal protocol that reaches MikroTik devices by MAC " +
      "address when no IP is reachable. For MAC-Winbox settings use `get_mac_winbox`; " +
      "for MAC-ping use `get_mac_ping`. Returns the full `/tool mac-server print` output.",
    async handler(_a, ctx) {
      ctx.info("Getting mac-server settings");
      const result = await executeMikrotikCommand("/tool mac-server print", ctx);
      return isEmpty(result) ? "Unable to read mac-server settings." : `MAC SERVER:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_mac_server",
    title: "Update MAC-Telnet Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update the MAC-Telnet server's `allowed-interface-list` (`/tool mac-server set`). " +
      "Controls which interface list accepts inbound MAC-Telnet sessions — the Layer-2 " +
      "terminal protocol for reaching the router by MAC address without an IP. " +
      "For MAC-Winbox interface control use `update_mac_winbox`; for MAC-ping toggle " +
      "use `update_mac_ping`. Returns the updated settings after the change.\n\n" +
      "Notes:\n" +
      "    allowed_interface_list: interface-list name, or 'all' / 'none'.",
    inputSchema: {
      allowed_interface_list: allowedList,
    },
    async handler(a, ctx) {
      return setAllowedList(ctx, "/tool mac-server", a.allowed_interface_list);
    },
  }),

  // ── MAC-Winbox server ───────────────────────────────────────────────────────
  defineTool({
    name: "get_mac_winbox",
    title: "Get MAC-Winbox Server Settings",
    annotations: READ,
    description:
      "Read MAC-Winbox server settings (`/tool mac-server mac-winbox`). Returns which " +
      "interface list is allowed to connect via Winbox over MAC (Layer-2 Winbox access " +
      "without an IP address). Distinct from MAC-Telnet — for MAC-Telnet settings use " +
      "`get_mac_server`; for MAC-ping use `get_mac_ping`. Returns the full " +
      "`/tool mac-server mac-winbox print` output.",
    async handler(_a, ctx) {
      ctx.info("Getting mac-winbox settings");
      const result = await executeMikrotikCommand("/tool mac-server mac-winbox print", ctx);
      return isEmpty(result)
        ? "Unable to read mac-winbox settings."
        : `MAC WINBOX SERVER:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_mac_winbox",
    title: "Update MAC-Winbox Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update the MAC-Winbox server's `allowed-interface-list` " +
      "(`/tool mac-server mac-winbox set`). Controls which interfaces accept Winbox " +
      "connections over MAC (Layer-2, no IP required). Set to an interface-list name, " +
      "'all', or 'none'. For MAC-Telnet interface control use `update_mac_server`; " +
      "for MAC-ping toggle use `update_mac_ping`. Returns the updated settings after the change.",
    inputSchema: {
      allowed_interface_list: allowedList,
    },
    async handler(a, ctx) {
      return setAllowedList(ctx, "/tool mac-server mac-winbox", a.allowed_interface_list);
    },
  }),

  // ── MAC-ping ────────────────────────────────────────────────────────────────
  defineTool({
    name: "get_mac_ping",
    title: "Get MAC-Ping Server Settings",
    annotations: READ,
    description:
      "Read MAC-ping server settings (`/tool mac-server ping`). Returns whether MAC-ping " +
      "is enabled — the Layer-2 ping that reaches devices by MAC address rather than IP, " +
      "used to check reachability when no IP is configured. For MAC-Telnet settings use " +
      "`get_mac_server`; for MAC-Winbox settings use `get_mac_winbox`. Returns the full " +
      "`/tool mac-server ping print` output.",
    async handler(_a, ctx) {
      ctx.info("Getting mac-ping settings");
      const result = await executeMikrotikCommand("/tool mac-server ping print", ctx);
      return isEmpty(result) ? "Unable to read mac-ping settings." : `MAC PING:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_mac_ping",
    title: "Update MAC-Ping Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable or disable the MAC-ping server (`/tool mac-server ping set`). Toggles " +
      "whether the router responds to Layer-2 MAC-ping requests (pings by MAC address, " +
      "no IP needed). Accepts a boolean `enabled` argument. For MAC-Telnet interface " +
      "control use `update_mac_server`; for MAC-Winbox use `update_mac_winbox`. " +
      "Returns the updated settings after the change.",
    inputSchema: {
      enabled: z.boolean().describe("Whether MAC-ping is enabled"),
    },
    async handler(a, ctx) {
      ctx.info(`Updating mac-ping: enabled=${a.enabled}`);
      const cmd = new Cmd("/tool mac-server ping set").bool("enabled", a.enabled).build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update mac-ping: ${result}`;
      const enabled = await executeMikrotikCommand(":put [/tool mac-server ping get enabled]", ctx);
      if (enabled.trim() !== String(a.enabled))
        return "Error: MAC ping change unconfirmed. Check get_mac_ping before retrying.";
      return `MAC ping updated successfully:\n\nenabled: ${a.enabled ? "yes" : "no"}`;
    },
  }),

  // ── Sessions ────────────────────────────────────────────────────────────────
  defineTool({
    name: "list_mac_server_sessions",
    title: "List MAC-Telnet Session Rows",
    annotations: READ,
    description:
      "List MAC-Telnet session rows (/tool mac-server sessions). MAC WinBox connections are excluded. " +
      "Filter by interface, client MAC and inclusive uptime in seconds. A stale row can have a zero MAC. " +
      "Check get_active_users for authenticated logins and their separate session IDs.",
    inputSchema: {
      interface_filter: z.string().optional(),
      src_address: z.mac().optional().describe("Exact client MAC address."),
      min_uptime_seconds: z.number().int().min(0).max(0xffffffff).optional(),
      max_uptime_seconds: z.number().int().min(0).max(0xffffffff).optional(),
      show_ids: z
        .boolean()
        .optional()
        .describe("Show MAC server row IDs. These differ from /user active IDs."),
    },
    async handler(a, ctx) {
      ctx.info("Listing mac-server sessions");
      if (
        a.min_uptime_seconds !== undefined &&
        a.max_uptime_seconds !== undefined &&
        a.min_uptime_seconds > a.max_uptime_seconds
      )
        return "Error: Minimum uptime exceeds maximum uptime.";
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.src_address) filters.push(`src-address=${quoted(a.src_address.toUpperCase())}`);
      if (a.min_uptime_seconds !== undefined)
        filters.push(`uptime>=${quoted(`${a.min_uptime_seconds}s`)}`);
      if (a.max_uptime_seconds !== undefined)
        filters.push(`uptime<=${quoted(`${a.max_uptime_seconds}s`)}`);
      const legacy = await isRouterOS6(ctx);
      // RouterOS 6 prints a header on empty tables and rejects show-ids.
      const cmd = new Cmd("/tool mac-server sessions print")
        .raw(a.show_ids ? "detail show-ids" : legacy ? "detail" : undefined)
        .raw(filters.length ? `where ${filters.join(" and ")}` : undefined);
      const query = cmd.build();
      const result = await executeMikrotikCommand(
        legacy && a.show_ids ? legacyPrint(query, ".id,interface,src-address,uptime") : query,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Unable to read MAC server sessions.";
      return isEmpty(result)
        ? "No active MAC-server sessions."
        : `MAC SERVER SESSIONS:\n\n${result}`;
    },
  }),
];
