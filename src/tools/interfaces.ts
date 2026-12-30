import { unsetProperties, interfaceName, mtuBytes } from "../core/schema";
import { interfacePrintModes, interfaceTypePattern } from "../core/routeros-menus";
/** Generic interfaces — `/interface`. */
import { terse, tersePrint } from "./_terse";
import { redactSecrets } from "../utils/redact-secrets";
import { rowId } from "./_row-operation";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, whereClause, looksLikeError, isEmpty, quoted } from "../core/routeros";

const flagTargets = z
  .array(
    z.object({
      menu: z.enum(["/interface", "/interface wireguard peers", "/ip route"]),
      id: rowId,
    }),
  )
  .min(1)
  .max(16);

const interfaceType = z
  .string()
  .regex(interfaceTypePattern)
  .optional()
  .describe("Exact RouterOS type label, e.g. ether, wg, bond, macvlan, vxlan or vrrp.");

async function verify(name: string, ctx: Parameters<typeof executeMikrotikCommand>[1]) {
  return redactSecrets(
    await executeMikrotikCommand(`/interface print detail where name=${quoted(name)}`, ctx),
  );
}

export const interfaceTools: ToolModule = [
  defineTool({
    name: "list_interfaces",
    title: "List All Network Interfaces",
    annotations: READ,
    description:
      "List all interfaces (`/interface print`) — the primary discovery tool for every interface name, type, and running state on the device (ethernet, bridge, WireGuard, PPPoE, VLAN, WiFi, SFP, LTE, loopback). " +
      "Filter by `type_filter` (e.g. 'ether', 'bridge', 'wg'), `name_filter` (partial name match), `running_only`, or `disabled_only`. Use exact_name for equality, print_mode for the layout and show_ids for stable IDs except in value-list. " +
      "For a single interface's full property block use `get_interface`; to create type-specific interfaces use `create_vlan_interface`, `create_wireguard_interface`, or `create_wireless_interface`. " +
      "Returns name, type, MAC, MTU, and running/disabled state for each matched interface.",
    inputSchema: {
      terse,
      print_mode: z
        .enum(interfacePrintModes)
        .optional()
        .describe(
          "Native layout. Omit the detail and terse flags when choosing a layout. Terse is limited to 100 rows and 16 KiB.",
        ),
      type_filter: interfaceType,
      exact_name: z
        .string()
        .min(1)
        .optional()
        .describe("Exact interface name. Use instead of name_filter."),
      detail: z.boolean().default(false),
      show_ids: z.boolean().default(false).describe("Include RouterOS .id values"),
      name_filter: z.string().optional().describe("Partial name match, e.g. 'ether'"),
      running_only: z.boolean().default(false),
      disabled_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing all interfaces");
      const filters: string[] = [];
      if (a.type_filter) filters.push(`type=${quoted(a.type_filter)}`);
      if (a.exact_name && a.name_filter) return "Error: Choose exact_name or name_filter.";
      if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.running_only) filters.push("running=yes");
      if (a.disabled_only) filters.push("disabled=yes");

      if (a.print_mode && (a.terse || a.detail))
        return "Error: Choose print_mode or the legacy detail and terse flags.";
      const layout = a.print_mode ?? (a.terse ? "terse" : a.detail ? "detail" : undefined);
      if (layout === "value-list" && a.show_ids)
        return "Error: RouterOS omits IDs in value-list. Choose brief, detail or terse with show_ids.";
      if (layout === "terse")
        return tersePrint("/interface", whereClause(filters), ctx, a.show_ids);
      const cmd = new Cmd("/interface print").raw(layout);
      if (a.show_ids) cmd.raw("show-ids");
      const result = await executeMikrotikCommand(
        cmd.raw(whereClause(filters).trim()).build().trim(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Interface listing failed.";
      return isEmpty(result)
        ? "No interfaces found matching the criteria."
        : `INTERFACES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_interface",
    title: "Get Network Interface Details",
    annotations: READ,
    description:
      "Get full detail for a single interface by exact name (`/interface print detail where name=<name>`). " +
      "Use when you already know the interface name and need its complete property set (MAC, MTU, type, running state, tx/rx counters). " +
      "To browse all interfaces or find a name first use `list_interfaces`. " +
      "Returns the full RouterOS detail block for the interface, or a not-found message if the name does not exist.",
    inputSchema: {
      name: z.string().describe("Exact interface name, e.g. 'ether1', 'wg0'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting interface details: name=${a.name}`);
      const result = await verify(a.name, ctx);
      return isEmpty(result)
        ? `Interface '${a.name}' not found.`
        : `INTERFACE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_interface_stats",
    title: "Get Network Interface Traffic & Drop Counters",
    annotations: READ,
    description:
      "Read per-interface traffic, drop, queue-drop, error, and FastPath counters " +
      "(`/interface print stats-detail` or `stats`). Use to diagnose packet loss, " +
      "`tx-queue-drop` saturation, link errors, or whether FastPath (`fp-rx`/`fp-tx`) is active " +
      "on Ethernet, WireGuard, GRE, or OpenVPN interfaces. " +
      "Filter by exact `name`, partial `name_filter`, `type_filter`, or `running_only`.",
    inputSchema: {
      name: z.string().optional().describe("Exact interface name, e.g. 'ether3' or 'gre-nl2'"),
      name_filter: z.string().optional().describe("Partial interface name regex/substring match"),
      type_filter: interfaceType,
      running_only: z.boolean().default(false),
      disabled_only: z.boolean().default(false),
      show_ids: z
        .boolean()
        .default(false)
        .describe("Show stable RouterOS row IDs with the counters."),
      detail: z
        .boolean()
        .default(true)
        .describe(
          "When true, uses `stats-detail` (includes tx-queue-drop, fp-rx/tx, errors); when false, compact `stats` table.",
        ),
    },
    async handler(a, ctx) {
      ctx.info("Getting interface statistics");
      const filters: string[] = [];
      if (a.name) filters.push(`name=${quoted(a.name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.type_filter) filters.push(`type=${quoted(a.type_filter)}`);
      if (a.running_only) filters.push("running=yes");

      if (a.disabled_only) filters.push("disabled=yes");
      const cmd = new Cmd("/interface print")
        .raw(a.detail ? "stats-detail" : "stats")
        .raw(a.show_ids ? "show-ids" : undefined)
        .raw(whereClause(filters).trim());
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Interface statistics unavailable.";
      return isEmpty(result)
        ? "No interface statistics found matching the criteria."
        : `INTERFACE STATS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "monitor_ethernet_interface",
    title: "Monitor Ethernet Link Status",
    annotations: READ,
    description:
      "Inspect live negotiated Ethernet link properties (`/interface ethernet monitor <name> once`) — " +
      "link status, negotiated speed/rate (e.g. 1Gbps), full-duplex state, flow control, and " +
      "advertised/link-partner capabilities. Bounded single snapshot (`once`).",
    inputSchema: {
      name: z.string().describe("Exact Ethernet interface name, e.g. 'ether1' or 'ether3'"),
    },
    async handler(a, ctx) {
      ctx.info(`Monitoring ethernet interface: name=${a.name}`);
      const result = redactSecrets(
        await executeMikrotikCommand(`/interface ethernet monitor ${quoted(a.name)} once`, ctx),
      );
      if (looksLikeError(result))
        return `Failed to monitor ethernet interface '${a.name}': ${result}`;
      return isEmpty(result)
        ? `Ethernet interface '${a.name}' not found.`
        : `ETHERNET MONITOR (${a.name}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ethernet_stats",
    title: "Get Ethernet Hardware MAC & PHY Counters",
    annotations: READ,
    description:
      "Read Ethernet hardware NIC/switch-chip counters (`/interface ethernet print stats`) — " +
      "rx/tx bytes, packets, FCS/CRC errors, alignment errors, pause frames, and drops. " +
      "Filter by exact `name` or partial `name_filter`.",
    inputSchema: {
      name: z.string().optional().describe("Exact Ethernet interface name, e.g. 'ether3'"),
      name_filter: z.string().optional().describe("Partial interface name regex/substring match"),
    },
    async handler(a, ctx) {
      ctx.info("Getting ethernet hardware stats");
      const filters: string[] = [];
      if (a.name) filters.push(`name=${quoted(a.name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      const result = await executeMikrotikCommand(
        `/interface ethernet print stats${whereClause(filters)}`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to get ethernet stats: ${result}`;
      return isEmpty(result)
        ? "No Ethernet interface stats found matching the criteria."
        : `ETHERNET STATS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "monitor_interface_traffic",
    title: "Monitor Live Interface Traffic Rates",
    annotations: READ,
    description:
      "Sample live rx/tx bits-per-second, packets-per-second, FastPath rx/tx rates, and " +
      "drops-per-second for one or more interfaces (`/interface monitor-traffic <ifaces> once`). " +
      "Bounded single snapshot (`once`) — never hangs the SSH channel.",
    inputSchema: {
      interfaces: z
        .array(z.string().min(1))
        .min(1)
        .max(10)
        .describe("One or more exact interface names, e.g. ['ether3', 'wg-gre-nl2']"),
    },
    async handler(a, ctx) {
      const cleaned = a.interfaces.map((n: string) => n.trim());
      if (!cleaned.length || cleaned.includes(""))
        return "Error: Provide at least one interface name and omit blank entries.";
      ctx.info(`Monitoring live traffic on: ${cleaned.join(", ")}`);
      // RouterOS requires parentheses to parse separately quoted names as one array.
      const names = cleaned.map(quoted).join(",");
      const cmd = new Cmd("/interface monitor-traffic")
        .raw(cleaned.length > 1 ? `(${names})` : names)
        .raw("once")
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to monitor interface traffic for ${cleaned.join(", ")}: ${result}`;
      return isEmpty(result)
        ? `No traffic data returned for ${cleaned.join(", ")}.`
        : `INTERFACE TRAFFIC (${cleaned.join(", ")}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_interface_lists",
    title: "List Interface Lists",
    annotations: READ,
    description:
      "Lists named interface lists (`/interface list print`) such as WAN, LAN, MGMT-VPN, " +
      "and custom firewall/routing groups. To see which interfaces belong to each list use " +
      "`list_interface_list_members`.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial interface-list name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing interface lists");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      const result = await executeMikrotikCommand(
        `/interface list print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No interface lists found matching the criteria."
        : `INTERFACE LISTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_interface_list_members",
    title: "List Interface List Members",
    annotations: READ,
    description:
      "Lists interface-list membership entries (`/interface list member print`), including " +
      "dynamic members (e.g. active OpenVPN/PPP interfaces added by a PPP profile). " +
      "Filter by `list_filter`, `interface_filter`, or `dynamic_only`. Use show_ids for stable IDs. D marks dynamic rows.",
    inputSchema: {
      list_filter: z
        .string()
        .optional()
        .describe("Exact or partial list name, e.g. 'WAN' or 'FIBER_OVPN'"),
      interface_filter: z.string().optional().describe("Partial interface name match"),
      dynamic_only: z.boolean().default(false).describe("Only show dynamic members"),
      show_ids: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing interface list members");
      const filters: string[] = [];
      if (a.list_filter) filters.push(`list~${quoted(a.list_filter)}`);
      if (a.interface_filter) filters.push(`interface~${quoted(a.interface_filter)}`);
      if (a.dynamic_only) filters.push("dynamic=yes");
      const result = await executeMikrotikCommand(
        new Cmd("/interface list member print")
          .raw(a.show_ids ? "show-ids" : undefined)
          .raw(whereClause(filters).trim())
          .build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Interface membership listing failed.";
      return isEmpty(result)
        ? "No interface list members found matching the criteria."
        : `INTERFACE LIST MEMBERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_disabled_flags",
    title: "Check Interface, Peer and Route Disabled Flags",
    annotations: READ,
    description:
      "Read only disabled flags for up to 16 exact RouterOS IDs in one request. Select fresh IDs from list_interfaces, list_wireguard_peers or list_routes. Missing and unavailable targets are distinct from enabled rows.",
    inputSchema: {
      targets: flagTargets,
    },
    async handler(a, ctx) {
      const targets = flagTargets.parse(a.targets);
      const cmd = new Cmd(":do {");
      for (const { menu, id } of targets) {
        const find = new Cmd(`${menu} find where`).set(".id", id).build();
        const get = new Cmd(`${menu} get`).raw(id).raw("disabled").build();
        cmd.raw(
          // RouterOS can return false for a nonexistent peer. Check existence after reading.
          `:do { :local flag "unavailable"; :do { :set flag [${get}] } on-error={}; :if ([:len [${find}]]=0) do={:put "missing"} else={:put $flag} };`,
        );
      }
      const values = (await executeMikrotikCommand(cmd.raw("}").build(), ctx))
        .trim()
        .split(/\r?\n/);
      if (
        values.length !== targets.length ||
        values.some((v) => !["true", "false", "missing", "unavailable"].includes(v))
      )
        return "Error: Unable to verify disabled flags.";
      return JSON.stringify(
        targets.map((target, i) => ({
          ...target,
          disabled: values[i] === "true" || values[i] === "false" ? values[i] === "true" : null,
          status: values[i] === "missing" || values[i] === "unavailable" ? values[i] : "found",
        })),
      );
    },
  }),
  defineTool({
    name: "enable_interface",
    title: "Enable a Network Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable a disabled interface (`/interface enable [find name=<name>]`) so it resumes passing traffic. " +
      "Idempotent — safe to call on an already-enabled interface. " +
      "To take an interface offline use `disable_interface`. " +
      "Returns the updated interface detail after enabling, confirming its new running state.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable interface '${a.name}': ${result}`;
      const details = await verify(a.name, ctx);
      return isEmpty(details)
        ? `Interface '${a.name}' not found.`
        : `Interface '${a.name}' enabled successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "disable_interface",
    title: "Disable a Network Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disable an active interface (`/interface disable [find name=<name>]`) so it stops forwarding traffic while remaining fully configured. " +
      "Idempotent — safe to call on an already-disabled interface. " +
      "To bring an interface back up use `enable_interface`. " +
      "Returns the updated interface detail after disabling, confirming its new state.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable interface '${a.name}': ${result}`;
      const details = await verify(a.name, ctx);
      return isEmpty(details)
        ? `Interface '${a.name}' not found.`
        : `Interface '${a.name}' disabled successfully:\n\n${details}`;
    },
  }),
  defineTool({
    name: "reset_interface_counters",

    title: "Reset counters on one interface",
    annotations: DESTRUCTIVE,
    description:
      "Reset traffic counters for one stable interface .id from list_interfaces with show_ids. Discards history for that interface. Confirm explicitly. Read fresh values with get_interface_stats.",
    inputSchema: { id: z.string().regex(/^\*[0-9A-Fa-f]+$/), confirm: z.boolean() },
    async handler({ id, confirm }, ctx) {
      if (!confirm) return "Error: Confirm the loss of this interface’s counters.";
      const count = new Cmd("/interface print count-only where").set(".id", id).build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Expected one existing interface.";
      const result = await executeMikrotikCommand(
        new Cmd("/interface reset-counters").set("numbers", id).build(),
        ctx,
      );
      return looksLikeError(result)
        ? "Error: RouterOS rejected counter reset."
        : `Counter reset accepted for ${id}. Traffic may increment counters immediately.`;
    },
  }),
  defineTool({
    name: "update_interface",

    title: "Edit an existing interface",
    annotations: DESTRUCTIVE,
    description:
      "Update one interface by exact name. Supports disabled, name, MTU, L2 MTU and comment where the driver allows it. Only supplied settings change. Only comment can be unset. Disabling an interface can disconnect management access. Confirm explicitly.",
    inputSchema: {
      name: interfaceName("Existing interface name"),
      confirm: z.boolean(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
      comment: z.string().optional(),
      new_name: interfaceName("New unique interface name").optional(),
      mtu: mtuBytes().optional(),
      l2mtu: mtuBytes().optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Confirm this change first.";
      if (a.unset?.some((k: string) => k !== "comment" || a.comment !== undefined))
        return "Error: Only comment can be cleared, without also setting it.";
      const find = new Cmd("find").set("name", a.name).build();
      const cmd = new Cmd("/interface set").raw(`[${find}]`);
      const before = cmd.build();
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.new_name !== undefined) cmd.set("name", a.new_name);
      if (a.mtu !== undefined) cmd.set("mtu", a.mtu);
      cmd.opt("l2mtu", a.l2mtu).bool("disabled", a.disabled);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const count = new Cmd("/interface print count-only where").set("name", a.name).build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Expected one existing interface.";
      if (
        a.new_name &&
        a.new_name !== a.name &&
        (
          await executeMikrotikCommand(
            new Cmd("/interface print count-only where").set("name", a.new_name).build(),
            ctx,
          )
        ).trim() !== "0"
      )
        return "Error: New interface name unavailable.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the interface change.";
      if (a.disabled !== undefined) {
        const check = new Cmd("/interface print count-only where")
          .set("name", a.new_name ?? a.name)
          .raw("and")
          .bool("disabled", a.disabled);
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return "Error: Interface state unconfirmed. Verify connectivity before retrying.";
      }
      return "Update accepted. Check the interface with get_interface.";
    },
  }),
];
