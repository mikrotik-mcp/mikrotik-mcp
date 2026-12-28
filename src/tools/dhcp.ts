/** DHCP servers, networks, and address pools — `/ip dhcp-server` and `/ip pool`. */
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { confirmScripts, eventScriptName } from "../core/schema";
import { copyDhcpRow, eventScriptError, eventScriptsMatch } from "./_checked-write";
import { setupDhcpServer } from "./_dhcp-setup";
import { rowOperation, matchLeaseServer } from "./_row-operation";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import { z } from "zod";
import { addVerifiedRow, addSelectors, addWithDetails } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const validServer = z
  .string()
  .regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}(?:,(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}){0,127}$/)
  .optional();
const alertTimeout = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => {
    if (value === "none") return true;
    const time = /^\d{1,3}:\d{2}$/.test(value) ? `${value}:00` : value;
    const seconds = /^\d+$/.test(time) ? Number(time) : exactRouterOSDurationSeconds(time);
    return seconds !== null && Number.isInteger(seconds) && seconds >= 0 && seconds <= 4294967295;
  }, "Use none or a RouterOS duration in whole seconds (0..4294967295).")
  .describe(
    "How long to remember an unknown server. Use 1h30m, 00:15:00, whole seconds, or none. Zero means none.",
  );

const Authoritative = z.enum(["yes", "no", "after-2sec-delay", "after-10sec-delay"]);

export const dhcpTools: ToolModule = [
  setupDhcpServer,
  defineTool({
    name: "create_dhcp_server",
    title: "Create DHCP Server Instance",
    annotations: WRITE,
    description:
      "Creates an IPv4 DHCP server (`/ip dhcp-server`) bound to a specific interface — assigns a name, address pool, lease time, and authoritative mode to the server process. " +
      "For the subnet parameters pushed to clients (gateway, DNS, domain, NTP) use `create_dhcp_network`. " +
      "For the IP address range the server draws from use `create_dhcp_pool`. " +
      "Returns the created server's full detail including its `.id`.\n\n" +
      'Notes:\n    lease_time: duration e.g. "1d", "12h", "30m", "1h30m"\n' +
      '    authoritative: "yes" | "no" | "after-2sec-delay" | "after-10sec-delay"',
    inputSchema: {
      copy_from: addSelectors.copy_from,
      add_dns_entries: z.boolean().optional(),
      add_dns_entries_suffix: z.string().trim().min(1).optional(),
      dhcp_option_set: z.string().trim().min(1).optional(),
      address_lists: z.string().trim().min(1).optional(),
      use_reconfigure: z.boolean().optional(),
      allow_dual_stack_queue: z.boolean().optional(),
      parent_queue: z.string().trim().min(1).optional(),
      bootp_lease_time: z.string().trim().min(1).optional(),
      dynamic_lease_identifiers: z.string().trim().min(1).optional(),
      insert_queue_before: z.string().trim().min(1).optional(),
      support_broadband_tr101: z.boolean().optional(),
      use_framed_as_classless: z.boolean().optional(),

      client_mac_limit: z.union([z.literal("unlimited"), z.number().int().positive()]).optional(),

      name: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("RouterOS generates a name if omitted. Required on copy."),
      interface: z.string(),
      lease_time: z
        .string()
        .optional()
        .describe('Lease duration (RouterOS default 30m), e.g. "1d", "12h", "30m", "1h30m"'),
      address_pool: z.string().optional(),
      disabled: z.boolean().optional(),
      authoritative: Authoritative.optional(),
      delay_threshold: z.string().optional(),
      add_arp: z
        .boolean()
        .optional()
        .describe(
          "Add dynamic ARP entry for each lease (use with reply-only ARP on the interface)",
        ),
      always_broadcast: z.boolean().optional().describe("Always send replies as broadcast"),
      ipv6_only_preferred: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ advertise DHCP option 108 for IPv6-only preferred clients"),
      bootp_support: z
        .enum(["none", "static", "dynamic"])
        .optional()
        .describe("Which BOOTP requests to answer"),
      conflict_detection: z
        .boolean()
        .optional()
        .describe("Ping/ARP-probe an address before offering it to detect conflicts"),
      use_radius: z
        .enum(["yes", "no", "accounting"])
        .optional()
        .describe("Use RADIUS for leases (accounting = RADIUS accounting only)"),
      relay: z.string().optional().describe("DHCP relay address this server services"),
      server_address: z
        .string()
        .optional()
        .describe("Override the server identifier address sent to clients"),
      lease_script: z.string().optional().describe("Script run on lease assign/release"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.name) return "Error: Supply a new name for the DHCP server copy.";
      ctx.info(`Creating DHCP server: name=${a.name ?? "auto"}, interface=${a.interface}`);

      const cmd = new Cmd("/ip dhcp-server add")
        .opt("name", a.name)
        .set("interface", a.interface)
        .opt("lease-time", a.lease_time)
        .opt("address-pool", a.address_pool)
        .bool("disabled", a.disabled)
        .opt("authoritative", a.authoritative)
        .opt("delay-threshold", a.delay_threshold)
        .bool("add-arp", a.add_arp)
        .bool("always-broadcast", a.always_broadcast)
        .bool("ipv6-only-preferred", a.ipv6_only_preferred)
        .opt("bootp-support", a.bootp_support)
        .bool("conflict-detection", a.conflict_detection)
        .opt("use-radius", a.use_radius)
        .opt("relay", a.relay)
        .opt("server-address", a.server_address)
        .opt("lease-script", a.lease_script)
        .opt("client-mac-limit", a.client_mac_limit)
        .bool("add-dns-entries", a.add_dns_entries)
        .opt("add-dns-entries-suffix", a.add_dns_entries_suffix)
        .opt("dhcp-option-set", a.dhcp_option_set)
        .opt("address-lists", a.address_lists)
        .bool("use-reconfigure", a.use_reconfigure)
        .bool("allow-dual-stack-queue", a.allow_dual_stack_queue)
        .opt("parent-queue", a.parent_queue)
        .opt("bootp-lease-time", a.bootp_lease_time)
        .opt("dynamic-lease-identifiers", a.dynamic_lease_identifiers)
        .opt("insert-queue-before", a.insert_queue_before)
        .bool("support-broadband-tr101", a.support_broadband_tr101)
        .bool("use-framed-as-classless", a.use_framed_as_classless)
        .opt("comment", a.comment);
      if (a.copy_from) return copyDhcpRow("/ip dhcp-server", cmd, ctx, a, a.lease_script);
      return addWithDetails("/ip dhcp-server", cmd, "DHCP server", ctx);
    },
  }),

  defineTool({
    name: "list_dhcp_servers",
    title: "List DHCP Servers",
    annotations: READ,
    description:
      "Lists all IPv4 DHCP server instances (`/ip dhcp-server`) — returns name, interface, address-pool, lease-time, authoritative mode, and enabled/disabled state for each. " +
      "Optionally filter by name substring (`name_filter`), exact interface (`interface_filter`), disabled-only, or invalid-only. " +
      "To inspect a single server in full detail use `get_dhcp_server`. " +
      "To configure the subnet/gateway/DNS parameters pushed to clients use `create_dhcp_network`; to configure the IP address ranges use `create_dhcp_pool`.",
    inputSchema: {
      name_filter: z.string().optional(),
      interface_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(
        `Listing DHCP servers with filters: name=${a.name_filter}, interface=${a.interface_filter}`,
      );

      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");

      const result = await executeMikrotikCommand(
        `/ip dhcp-server print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No DHCP servers found matching the criteria."
        : `DHCP SERVERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_dhcp_server",
    title: "Get DHCP Server Details",
    annotations: READ,
    description:
      "Fetches full detail for a single IPv4 DHCP server (`/ip dhcp-server print detail`) by name — returns all fields including `.id`, bound interface, address-pool, lease-time, authoritative mode, and status flags. " +
      "Use `list_dhcp_servers` first to discover server names. " +
      "To create or update the subnet/gateway/DNS parameters this server advertises use `create_dhcp_network`; to create or update the IP pool range use `create_dhcp_pool`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting DHCP server details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip dhcp-server print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `DHCP server '${a.name}' not found.`
        : `DHCP SERVER DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "create_dhcp_network",
    title: "Create DHCP Network (Subnet Parameters)",
    annotations: WRITE,
    description:
      "Creates an IPv4 DHCP network entry (`/ip dhcp-server network`) that defines the subnet parameters pushed to DHCP clients — including gateway, DNS servers, domain, WINS servers, NTP servers, and DHCP options for a given address prefix. " +
      "This is the network/scope record, NOT the server process; to create the server process itself use `create_dhcp_server`. " +
      "To define the IP range the server assigns use `create_dhcp_pool`. " +
      "dns_servers, wins_servers, and ntp_servers accept arrays of IP address strings; dhcp_option accepts an array of DHCP option names. " +
      "Returns the created network entry's full detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ntp_none: z.boolean().optional(),

      network: z.string(),
      gateway: z
        .union([z.string(), z.array(z.ipv4()).min(1)])
        .optional()
        .describe(
          "One gateway, comma-separated addresses, or a list of IPv4 gateways. Omit for no gateway or to inherit.",
        ),
      netmask: z.string().optional(),
      dns_servers: z.array(z.string()).optional(),
      domain: z.string().optional(),
      wins_servers: z.array(z.string()).optional(),
      ntp_servers: z.array(z.string()).optional(),
      dhcp_option: z.array(z.string()).optional(),
      dhcp_option_set: z
        .string()
        .optional()
        .describe("Named option set (`/ip dhcp-server option sets`) to append"),
      cmr_none: z.boolean().optional(),
      cmr_server: z.ipv4().optional(),
      dns_none: z
        .boolean()
        .optional()
        .describe("Do not send any DNS server to clients (overrides dns_servers)"),
      next_server: z.string().optional().describe("Next-server (siaddr) address for PXE/TFTP boot"),
      boot_file_name: z
        .string()
        .optional()
        .describe("Boot file name (option 67) for PXE/TFTP boot"),
      caps_manager: z
        .array(z.string())
        .optional()
        .describe("CAPsMAN address(es) advertised to CAPs via DHCP"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating DHCP network: network=${a.network}, gateway=${a.gateway}`);

      const builder = new Cmd("/ip dhcp-server network add")
        .set("address", a.network)
        .opt("gateway", Array.isArray(a.gateway) ? a.gateway.join(",") : a.gateway)
        .opt("netmask", a.netmask)
        .opt("dns-server", a.dns_servers?.length ? a.dns_servers.join(",") : undefined)
        .opt("domain", a.domain)
        .opt("wins-server", a.wins_servers?.length ? a.wins_servers.join(",") : undefined)
        .opt("ntp-server", a.ntp_servers?.length ? a.ntp_servers.join(",") : undefined)
        .opt("dhcp-option", a.dhcp_option?.length ? a.dhcp_option.join(",") : undefined)
        .opt("dhcp-option-set", a.dhcp_option_set)
        .bool("ntp-none", a.ntp_none)
        .bool("dns-none", a.dns_none)
        .bool("cmr-none", a.cmr_none)
        .opt("cmr-server", a.cmr_server)
        .opt("next-server", a.next_server)
        .opt("boot-file-name", a.boot_file_name)
        .opt("caps-manager", a.caps_manager?.length ? a.caps_manager.join(",") : undefined)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/ip dhcp-server network", builder, ctx, a);
      const cmd = builder.build();

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create DHCP network: ${result}`;

      const details = await executeMikrotikCommand(
        `/ip dhcp-server network print detail where address=${quoted(a.network)}`,
        ctx,
      );
      return `DHCP network created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "create_dhcp_pool",
    title: "Create IP Address Pool",
    annotations: WRITE,
    description:
      "Creates an IPv4 address pool (`/ip pool`) that defines IP ranges a DHCP server (or PPP) can assign to clients. " +
      "To create the DHCP server process that uses this pool, call `create_dhcp_server` with `address_pool` set to this pool's name. " +
      "Optionally chains to `next_pool` when this pool is exhausted. " +
      "Returns the created pool's full detail including its `.id`.\n\n" +
      'Notes:\n    ranges: hyphen-separated range e.g. "192.168.1.1-192.168.1.100"\n' +
      '        Multiple ranges comma-separated: "10.0.0.1-10.0.0.50,10.0.0.100-10.0.0.120"',
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string(),
      ranges: z.string().describe('IP range(s) e.g. "192.168.1.1-192.168.1.100"'),
      next_pool: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating DHCP pool: name=${a.name}, ranges=${a.ranges}`);

      const builder = new Cmd("/ip pool add")
        .set("name", a.name)
        .set("ranges", a.ranges)
        .opt("next-pool", a.next_pool)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/ip pool", builder, ctx, a);
      const cmd = builder.build();

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create DHCP pool: ${result}`;

      const details = await executeMikrotikCommand(
        `/ip pool print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `DHCP pool created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_dhcp_server",
    title: "Remove DHCP Server Instance",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes an IPv4 DHCP server instance (`/ip dhcp-server remove`) by name — first verifies existence via count-only, then deletes. " +
      "Does NOT remove the associated network entry (`/ip dhcp-server network`) or address pool (`/ip pool`); those must be removed separately. " +
      "Stops DHCP service on the bound interface immediately. " +
      "Use `list_dhcp_servers` to confirm the server name before removing.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing DHCP server: name=${a.name}`);

      const count = await executeMikrotikCommand(
        `/ip dhcp-server print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `DHCP server '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/ip dhcp-server remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove DHCP server: ${result}`;

      return `DHCP server '${a.name}' removed successfully.`;
    },
  }),
  defineTool({
    name: "list_dhcp_networks",
    title: "List IPv4 DHCP Networks",
    annotations: READ,
    description:
      "Read IPv4 DHCP subnet options, gateways, DNS and stable IDs from /ip dhcp-server network print. Optionally select an exact network prefix. Does not list leases or DHCP clients.",
    inputSchema: { network: z.cidrv4().optional() },
    async handler(a, ctx) {
      const cmd = new Cmd("/ip dhcp-server network print detail show-ids");
      if (a.network) cmd.raw("where").set("address", a.network);
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(cmd.build()) : cmd.build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Failed to list DHCP networks.";
      return isEmpty(result) ? "No matching DHCP networks." : result;
    },
  }),
  defineTool({
    name: "add_dhcp_alert",

    title: "Create a DHCP server alert",
    annotations: WRITE,
    description:
      "Create a DHCP server alert on one interface. Set an optional list of trusted server MAC addresses and alert timeout. Set on_alert to a reviewed saved script name with confirm_scripts=true to run it when an unknown server is detected. Verify the interface before deploying as the router may send DHCP discovery requests.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      interface: z.string().min(1),
      valid_server: validServer.describe(
        "Comma-separated trusted MAC addresses. Use this or valid_servers.",
      ),
      valid_servers: z
        .array(z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/))
        .min(1)
        .max(128)
        .optional(),
      alert_timeout: alertTimeout.optional(),
      on_alert: eventScriptName.optional(),
      confirm_scripts: confirmScripts,
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.valid_server !== undefined && a.valid_servers !== undefined)
        return "Error: Supply valid_server or valid_servers, not both.";
      const error = await eventScriptError(ctx, [a.on_alert], a.confirm_scripts);
      if (error) return error;
      const cmd = new Cmd("/ip dhcp-server alert add")
        .opt("on-alert", a.on_alert)
        .set("interface", a.interface)
        .opt("alert-timeout", a.alert_timeout)
        .bool("disabled", a.disabled)
        .opt("comment", a.comment);
      const valid = a.valid_server ?? a.valid_servers?.join(",");
      if (valid) cmd.set("valid-server", valid.toUpperCase());
      if (a.copy_from) return copyDhcpRow("/ip dhcp-server alert", cmd, ctx, a, a.on_alert);
      const result = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx)
      ).trim();
      if (looksLikeError(result)) return "Error: DHCP alert rejected.";
      if (!/^\*[0-9A-Fa-f]+$/.test(result))
        return "Error: Creation unconfirmed. Refresh the alert list before retrying.";
      const check = new Cmd("/ip dhcp-server alert print count-only where")
        .set(".id", result)
        .raw("and")
        .set("interface", a.interface);
      return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1" &&
        (await eventScriptsMatch(ctx, "/ip dhcp-server alert", result, { "on-alert": a.on_alert }))
        ? `DHCP alert verified: ${result}`
        : "Error: DHCP alert not verified. Refresh before retrying.";
    },
  }),
  defineTool({
    name: "update_dhcp_alert",

    title: "Edit a DHCP alert",
    annotations: DANGEROUS,
    description:
      "Change the interface, timeout, trusted server MACs or on_alert script. Confirm a fresh stable .id. Use a reviewed saved script name and confirm_scripts=true to bind an alert. Use unset to clear on_alert or comment.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm: z.boolean(),
      unset: z
        .array(z.enum(["comment", "on-alert", "on_alert"]))
        .max(2)
        .optional(),
      interface: z.string().min(1).max(128).optional(),
      alert_timeout: alertTimeout.optional(),
      on_alert: eventScriptName.optional(),
      confirm_scripts: confirmScripts,
      valid_server: validServer,
      disabled: z.boolean().optional(),
      comment: z.string().max(512).optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Explicit confirmation required.";
      const unset = a.unset?.map((k: string) => k.replaceAll("_", "-")) ?? [];
      if (new Set(unset).size !== unset.length) return "Error: Duplicate unset option.";
      if (unset.includes("on-alert") && a.on_alert !== undefined)
        return "Error: Cannot set and clear the alert script together.";
      if (unset.includes("comment") && a.comment !== undefined)
        return "Error: Cannot set and clear the comment together.";

      const cmd = new Cmd("/ip dhcp-server alert set").set("numbers", a.id);
      const before = cmd.build();
      if (a.interface !== undefined) cmd.set("interface", a.interface);
      if (a.alert_timeout !== undefined) cmd.set("alert-timeout", a.alert_timeout);
      if (a.valid_server !== undefined) cmd.set("valid-server", a.valid_server);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      const hook = unset.includes("on-alert") ? "" : a.on_alert;
      if (hook !== undefined) cmd.set("on-alert", hook);
      if (unset.includes("comment")) cmd.set("comment", "");
      const error = await eventScriptError(ctx, [a.on_alert], a.confirm_scripts);
      if (error) return error;
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = new Cmd("/ip dhcp-server alert print count-only where")
        .set(".id", a.id)
        .build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Row missing or inaccessible.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Edit unconfirmed. Refresh the table before retrying.";
      if (!(await eventScriptsMatch(ctx, "/ip dhcp-server alert", a.id, { "on-alert": hook })))
        return "Error: Alert script change unconfirmed. Verify the row before retrying.";
      return "Edit accepted. Read the row again to confirm effective values.";
    },
  }),
  defineTool({
    name: "list_dhcp_leases",
    title: "List DHCP leases",
    annotations: READ,
    description:
      "Read leases by server, status, static/dynamic state, MAC or address. Omit server for every server. Use all for leases shared by all servers. Returns stable IDs, lease status and addressing without client scripts.",
    inputSchema: {
      server: z.string().trim().min(1).optional(),
      address: z.ipv4().optional(),
      mac_address: z.mac().optional(),
      status: z
        .enum([
          "waiting",
          "testing",
          "declined",
          "offered",
          "bound",
          "authorizing",
          "conflict",
          "busy",
        ])
        .optional(),
      dynamic: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const cmd = new Cmd("/ip dhcp-server lease print detail show-ids without-paging");
      const fields =
        "address,mac-address,server,host-name,status,dynamic,disabled,expires-after,rate-limit,comment";
      if (!legacy) cmd.set("proplist", fields);
      const where = matchLeaseServer(new Cmd("where"), a.server)
        .opt("address", a.address)
        .opt("mac-address", a.mac_address)
        .opt("status", a.status)
        .bool("dynamic", a.dynamic)
        .build();
      if (where !== "where") cmd.raw(where);
      const out = await executeMikrotikCommand(
        legacy ? legacyPrint(cmd.build(), `.id,${fields}`) : cmd.build(),
        ctx,
        { maxMs: 15000 },
      );
      return looksLikeError(out)
        ? "Error: Unable to read leases."
        : isEmpty(out)
          ? "No matching leases."
          : out;
    },
  }),
  rowOperation({
    name: "update_dhcp_lease",
    title: "Update dhcp lease",
    path: "/ip dhcp-server lease",
    operation: "set",
    description:
      "Change one static lease. Supply its current server and stable ID. Pin a dynamic lease first. Use new_server to move the lease to an existing DHCP server or all. Check address availability and overlapping pools first.",
    fields: {
      agent_circuit_id: z.string().trim().min(1).optional(),
      agent_remote_id: z.string().trim().min(1).optional(),
      dhcp_option: z.string().trim().min(1).optional(),
      insert_queue_before: z.string().trim().min(1).optional(),
      use_src_mac: z.boolean().optional(),
      allow_dual_stack_queue: z.boolean().optional(),

      server: z.string().trim().min(1),
      new_server: z
        .string()
        .trim()
        .min(1)
        .regex(/^\P{Cc}+$/u)
        .optional(),
      address: z.ipv4().optional(),
      mac_address: z.mac().optional(),
      lease_time: z.string().trim().min(1).optional(),
      rate_limit: z.string().trim().min(1).optional(),
      dhcp_option_set: z.string().trim().min(1).optional(),
      address_lists: z.string().trim().min(1).optional(),
      block_access: z.boolean().optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
      client_id: z.string().trim().min(1).optional(),
      parent_queue: z.string().trim().min(1).optional(),
      queue_type: z.string().trim().min(1).optional(),
      routes: z.string().trim().min(1).optional(),
      always_broadcast: z.boolean().optional(),
    },
    staticOnly: true,
    serverSelector: true,
  }),
];
