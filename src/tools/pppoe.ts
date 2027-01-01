/** PPPoE client and server — `/interface pppoe-client` & `/interface pppoe-server`. */
import { monitorHelp, monitorOptions, readMonitor, hasMonitorOptions } from "./_monitor";
import { redactSecrets } from "../utils/redact-secrets";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { z } from "zod";
import { resolveSingleRowId } from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";
import { getSafeModeManager } from "../ssh/safe-mode";
import { resolveDeviceName } from "../core/runtime";
import {
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  defineTool,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, parseItemId, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { pppoeMtu, pppMrru, pppKeepalive, padoDelay, pppSessions } from "./_interface-options";
import { interfaceName, routeDistance, unsetProperties } from "../core/schema";

export const AllowedMethods = z
  .string()
  .regex(/^(pap|chap|mschap1|mschap2)(,(pap|chap|mschap1|mschap2))*$/);
export const HostUniq = z.string().regex(/^(?:0[xX])?(?:[0-9a-fA-F]{2})+$/);
export const VlanRanges = z.string().refine(
  (value) =>
    value.split(",").every((item) => {
      if (!/^\d{1,4}(-\d{1,4})?$/.test(item)) return false;
      const [start, end = start] = item.split("-").map(Number);
      return start >= 1 && start <= end && end <= 4094;
    }),
  "Expected VLAN IDs or ascending ranges in 1..4094, e.g. 100-115,120",
);
export const pppoeTools: ToolModule = [
  // ── PPPoE Client — `/interface pppoe-client` ─────────────────────────────
  defineTool({
    name: "create_pppoe_client",
    title: "Create PPPoE Client Interface",
    annotations: WRITE,
    description:
      "Creates a PPPoE client interface (`/interface pppoe-client add`) for ISP WAN uplinks " +
      "(ADSL/VDSL/FTTH). Supports username/password, service-name, default route, peer DNS, " +
      "MTU/MRU, dial-on-demand, keepalive-timeout, and profile.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Supply the destination interface, name, user and replacement password. Set disabled=true. Omitted route and DNS settings are inherited.",
      ),
      allow: AllowedMethods.optional(),
      host_uniq: HostUniq.optional(),

      name: interfaceName("PPPoE client interface name, e.g. 'pppoe-out1'"),
      interface: z.string().describe("Underlying Ethernet/VLAN interface facing the ISP"),
      user: z.string().describe("PPPoE account username"),
      password: z.string().optional().describe("PPPoE account password"),
      service_name: z.string().optional().describe("ISP PPPoE service name"),
      ac_name: z.string().optional().describe("Access Concentrator name"),
      profile: z.string().optional().describe("PPP profile name (default: 'default')"),
      add_default_route: z
        .boolean()
        .optional()
        .describe("Install default route via PPPoE. Defaults to true except on copies."),
      default_route_distance: routeDistance().optional(),
      use_peer_dns: z
        .boolean()
        .optional()
        .describe("Accept DNS servers from ISP. Defaults to false except on copies."),
      dial_on_demand: z.boolean().optional(),
      max_mtu: pppoeMtu.optional().describe("Max MTU, e.g. 1480 or 1492"),
      max_mru: pppoeMtu.optional(),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
      comment: z.string().optional(),
      disabled: z
        .boolean()
        .optional()
        .describe(
          "Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3).",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Creating PPPoE client: name=${a.name}, interface=${a.interface}`);
      const cmd = new Cmd("/interface pppoe-client add")
        .set("name", a.name)
        .set("interface", a.interface)
        .set("user", a.user)
        .opt("password", a.password)
        .opt("service-name", a.service_name)
        .opt("ac-name", a.ac_name)
        .opt("allow", a.allow)
        .opt("host-uniq", a.host_uniq)
        .opt("profile", a.profile)
        .bool("add-default-route", a.add_default_route ?? (a.copy_from ? undefined : true))
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns ?? (a.copy_from ? undefined : false))
        .bool("dial-on-demand", a.dial_on_demand)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) {
        if (!a.disabled || !a.password || !a.user.trim() || !a.interface.trim())
          return "Error: Supply interface, user, password and disabled=true for the PPPoE copy.";
        const findCreated = new Cmd("/interface pppoe-client find where").set("name", a.name);
        return addVerifiedRow("/interface pppoe-client", cmd, ctx, {
          copy_from: a.copy_from,
          findCreated,
        }).catch(() => "Error: Copy unconfirmed. Verify state before retrying.");
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create PPPoE client: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface pppoe-client print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `PPPoE client created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "list_pppoe_clients",
    title: "List PPPoE Client Interfaces",
    annotations: READ,
    description:
      "Lists configured PPPoE client interfaces (`/interface pppoe-client print detail`). " +
      "Optional `name_filter` and `interface_filter`.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
      interface_filter: z.string().optional().describe("Exact underlying interface name"),
    },
    async handler(a, ctx) {
      ctx.info("Listing PPPoE clients");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      const result = await executeMikrotikCommand(
        `/interface pppoe-client print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No PPPoE clients found."
        : `PPPOE CLIENTS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "monitor_pppoe_client",
    title: "Monitor PPPoE Client Status",
    annotations: READ,
    description:
      `Reads live PPPoE client session status (\`/interface pppoe-client monitor ... once\`) — ` +
      `status (connected/dialing/disconnected), uptime, AC name, AC MAC, local/remote IP, and MTU.${
        monitorHelp
      }`,
    inputSchema: { ...monitorOptions, name: z.string().describe("PPPoE client interface name") },
    async handler(a, ctx) {
      if (hasMonitorOptions(a)) return readMonitor("/interface/pppoe-client", a, ctx);
      ctx.info(`Monitoring PPPoE client: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface pppoe-client monitor [find name=${quoted(a.name)}] once`,
        ctx,
      );
      return isEmpty(result)
        ? `PPPoE client '${a.name}' not found or no status returned.`
        : `PPPOE CLIENT STATUS (${a.name}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "reconnect_pppoe_client",
    title: "Reconnect an Enabled PPPoE Client",
    annotations: DANGEROUS,
    description:
      "Interrupt one enabled PPPoE client for 500 ms in a router-local job, then check administrative and running state. May disconnect management. Requires alternate access and exact name confirmation. Unsupported during Safe Mode.",
    inputSchema: {
      name: z.string().min(1),
      confirm_target: z
        .string()
        .min(1)
        .describe("Repeat the exact name to confirm interruption and alternate access."),
    },
    async handler({ name, confirm_target }, ctx) {
      if (!name.trim() || name !== confirm_target)
        return "Error: Confirm the exact PPPoE client name.";
      const safe = getSafeModeManager(resolveDeviceName(ctx.device));
      if (safe.isActive || safe.requiresRecovery)
        return "Error: Resolve Safe Mode before reconnecting.";
      const find = new Cmd("/interface pppoe-client find where")
        .set("name", name)
        .raw("and disabled=no")
        .build();
      const id = parseItemId(await executeMikrotikCommand(`:put [${find}]`, ctx));
      if (!id?.startsWith("*"))
        return "Error: Expected one enabled PPPoE client. No reconnect scheduled.";
      const target = new Cmd("/interface pppoe-client find where")
        .set(".id", id)
        .raw("and")
        .set("name", name)
        .build();
      // :execute survives SSH loss but cannot capture the caller's local variables.
      const job = `:put [:execute { :if ([:len [${target} and disabled=no]]=1) do={ /interface pppoe-client disable ${id}; :delay 500ms; /interface pppoe-client enable ${id} } }]`;
      const raw = await executeMikrotikCommand(job, ctx).catch(() => "");
      const unknown =
        "Error: Reconnect unconfirmed. Inspect monitor_pppoe_client through alternate access before retrying.";
      if (!parseItemId(raw)?.startsWith("*")) return unknown;
      const check = `:delay 1s; :local ids [${target}]; :if ([:len $ids]=1) do={ :local target [:pick $ids 0]; :for i from=1 to=8 do={ :if (![/interface pppoe-client get $target running]) do={ :delay 500ms } }; :put [/interface pppoe-client get $target disabled]; :put [/interface pppoe-client get $target running] }`;
      const state = await executeMikrotikCommand(check, ctx, { maxMs: 7000 }).catch(() => "");
      const values = /^(true|false)\s+(true|false)$/.exec(state.trim());
      if (!values) return unknown;
      if (values[1] === "true")
        return "Error: PPPoE client is still disabled. Check through alternate access immediately.";
      return values[2] === "true"
        ? "PPPoE client enabled and running after the reconnect request."
        : "PPPoE client enabled. Session not running after five seconds. Check monitor_pppoe_client.";
    },
  }),
  defineTool({
    name: "update_pppoe_client",
    title: "Update PPPoE Client Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing PPPoE client (`/interface pppoe-client set [find name=...]`). " +
      "Supports `unset` to clear optional fields.",
    inputSchema: {
      allow: AllowedMethods.optional(),
      host_uniq: HostUniq.optional(),

      name: z.string().describe("Current PPPoE client name"),
      new_name: interfaceName("Optional new name").optional(),
      interface: z.string().optional(),
      user: z.string().optional(),
      password: z.string().optional(),
      service_name: z.string().optional(),
      ac_name: z.string().optional(),
      profile: z.string().optional(),
      add_default_route: z.boolean().optional(),
      default_route_distance: routeDistance().optional(),
      use_peer_dns: z.boolean().optional(),
      dial_on_demand: z.boolean().optional(),
      max_mtu: pppoeMtu.optional(),
      max_mru: pppoeMtu.optional(),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating PPPoE client: name=${a.name}`);
      const base = `/interface pppoe-client set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("interface", a.interface)
        .opt("user", a.user)
        .opt("password", a.password)
        .opt("service-name", a.service_name)
        .opt("ac-name", a.ac_name)
        .opt("allow", a.allow)
        .opt("host-uniq", a.host_uniq)
        .opt("profile", a.profile)
        .bool("add-default-route", a.add_default_route)
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns)
        .bool("dial-on-demand", a.dial_on_demand)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update PPPoE client: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface pppoe-client print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `PPPoE client '${a.name}' not found.`
        : `PPPoE client updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_pppoe_client",
    title: "Remove PPPoE Client Interface",
    annotations: DESTRUCTIVE,
    description: "Permanently removes a PPPoE client interface (`/interface pppoe-client remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing PPPoE client: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface pppoe-client print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `PPPoE client '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface pppoe-client remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove PPPoE client: ${redactSecrets(result)}`;
      return `PPPoE client '${a.name}' removed successfully.`;
    },
  }),

  // ── PPPoE Server — `/interface pppoe-server server` ──────────────────────
  defineTool({
    name: "create_pppoe_server",
    title: "Create PPPoE Server Instance",
    annotations: WRITE,
    description:
      "Creates a PPPoE server listener on an interface (`/interface pppoe-server server add`) " +
      "to accept PPPoE subscriber connections (ISP / access concentrator).",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Supply an unused service-name and interface pair. Stage with disabled=true.",
      ),
      accept_empty_service: z.boolean().optional(),
      accept_untagged: z.boolean().optional(),
      pado_delay: padoDelay.optional(),
      pppoe_over_vlan_range: VlanRanges.optional(),

      service_name: z.string().describe("PPPoE service name"),
      interface: z.string().describe("Interface on which to listen for PPPoE discovery"),
      default_profile: z.string().optional().describe("PPP profile for incoming sessions"),
      max_mtu: pppoeMtu.optional(),
      max_mru: pppoeMtu.optional(),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
      max_sessions: pppSessions.optional(),
      one_session_per_host: z.boolean().optional(),
      authentication: z
        .string()
        .optional()
        .describe("Comma-separated methods: pap,chap,mschap1,mschap2"),
      comment: z.string().optional(),
      disabled: z
        .boolean()
        .optional()
        .describe(
          "Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3).",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Creating PPPoE server: service=${a.service_name}, interface=${a.interface}`);
      const cmd = new Cmd("/interface pppoe-server server add")
        .set("service-name", a.service_name)
        .set("interface", a.interface)
        .opt("default-profile", a.default_profile)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .bool("accept-empty-service", a.accept_empty_service)
        .bool("accept-untagged", a.accept_untagged)
        .opt("pado-delay", a.pado_delay)
        .opt("pppoe-over-vlan-range", a.pppoe_over_vlan_range)
        .opt("max-sessions", a.max_sessions)
        .bool("one-session-per-host", a.one_session_per_host)
        .opt("authentication", a.authentication)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) {
        if (!a.disabled || !a.interface.trim())
          return "Error: Supply the destination interface and disabled=true for a PPPoE server copy.";
        const findCreated = new Cmd("/interface pppoe-server server find where")
          .set("service-name", a.service_name)
          .raw("and")
          .set("interface", a.interface);
        return addVerifiedRow("/interface pppoe-server server", cmd, ctx, {
          copy_from: a.copy_from,
          findCreated,
        }).catch(() => "Error: Copy unconfirmed. Verify state before retrying.");
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create PPPoE server: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface pppoe-server server print detail where service-name=${quoted(a.service_name)} and interface=${quoted(a.interface)}`,
        ctx,
      );
      return `PPPoE server created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_pppoe_servers",
    title: "List PPPoE Server Instances",
    annotations: READ,
    description:
      "Lists configured PPPoE server listeners (`/interface pppoe-server server print detail`) " +
      "and active bindings when `include_bindings=true`.",
    inputSchema: {
      include_bindings: z
        .boolean()
        .default(false)
        .describe("Also list `/interface pppoe-server print` bindings"),
    },
    async handler(a, ctx) {
      ctx.info("Listing PPPoE servers");
      const servers = await executeMikrotikCommand(
        "/interface pppoe-server server print detail",
        ctx,
      );
      if (!a.include_bindings) {
        return isEmpty(servers) ? "No PPPoE servers configured." : `PPPOE SERVERS:\n\n${servers}`;
      }
      const bindings = await executeMikrotikCommand("/interface pppoe-server print detail", ctx);
      return `PPPOE SERVERS:\n\n${isEmpty(servers) ? "(none)" : servers}\n\nPPPOE SERVER BINDINGS:\n\n${isEmpty(bindings) ? "(none)" : bindings}`;
    },
  }),

  defineTool({
    name: "update_pppoe_server",
    title: "Update PPPoE Server Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update one PPPoE server by unique service name. The current service name must match exactly one listener.",
    inputSchema: {
      accept_empty_service: z.boolean().optional(),
      accept_untagged: z.boolean().optional(),
      pado_delay: padoDelay.optional(),
      pppoe_over_vlan_range: VlanRanges.optional(),

      service_name: z.string().describe("Current service-name"),
      new_service_name: z.string().optional(),
      interface: z.string().optional(),
      default_profile: z.string().optional(),
      max_mtu: pppoeMtu.optional(),
      max_mru: pppoeMtu.optional(),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
      max_sessions: pppSessions.optional(),
      one_session_per_host: z.boolean().optional(),
      authentication: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating PPPoE server: service=${a.service_name}`);
      const base = "/interface pppoe-server server set";
      const cmd = new Cmd(base)
        .opt("service-name", a.new_service_name)
        .opt("interface", a.interface)
        .opt("default-profile", a.default_profile)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .bool("accept-empty-service", a.accept_empty_service)
        .bool("accept-untagged", a.accept_untagged)
        .opt("pado-delay", a.pado_delay)
        .opt("pppoe-over-vlan-range", a.pppoe_over_vlan_range)
        .opt("max-sessions", a.max_sessions)
        .bool("one-session-per-host", a.one_session_per_host)
        .opt("authentication", a.authentication)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      if (cmd.build() === base) return "No updates specified.";
      const id = await resolveSingleRowId(
        "/interface pppoe-server server",
        "service-name",
        a.service_name,
        undefined,
        ctx,
      );
      if (!id) return "Error: PPPoE server not found or service name is ambiguous.";
      const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
      if (looksLikeError(result)) return `Failed to update PPPoE server: ${result}`;
      const details = await executeMikrotikCommand(
        new Cmd("/interface pppoe-server server print detail where")
          .set(".id", id)
          .raw("and")
          .set("service-name", a.new_service_name ?? a.service_name)
          .build(),
        ctx,
      );
      return isEmpty(details) || looksLikeError(details)
        ? "Error: PPPoE server update unconfirmed. Verify the listener before retrying."
        : `PPPoE server updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_pppoe_server",
    title: "Remove PPPoE Server Instance",
    annotations: DESTRUCTIVE,
    description: "Remove one PPPoE server listener by unique service name.",
    inputSchema: { service_name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing PPPoE server: service=${a.service_name}`);
      const id = await resolveSingleRowId(
        "/interface pppoe-server server",
        "service-name",
        a.service_name,
        undefined,
        ctx,
      );
      if (!id) return "Error: PPPoE server not found or service name is ambiguous.";
      const result = await executeMikrotikCommand(
        new Cmd("/interface pppoe-server server remove").set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove PPPoE server: ${result}`;
      return `PPPoE server '${a.service_name}' removed successfully.`;
    },
  }),
];
