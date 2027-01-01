/** DHCP servers, networks, and address pools — `/ip dhcp-server` and `/ip pool`. */
import {
  addDhcpAssignments,
  dhcpOptionHint,
  dhcpSetHint,
  dhcpAssignment,
  resolveDhcpAssignment,
} from "./_dhcp-options";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import {
  dhcpClientMacLimit,
  dhcpNetworkMask,
  dhcpNetworkPrefix,
  dhcpAddressList,
  dhcpSubnet,
  dhcpLeaseStatus,
  dhcpLeaseTime,
  dhcpAllocationTime,
  dhcpAgentId,
  dhcpBootpTime,
  dhcpDelay,
  confirmScripts,
  eventScriptName,
} from "../core/schema";
import { copyDhcpRow, eventScriptError, eventScriptsMatch } from "./_checked-write";
import { createPool } from "./ip-pool";
import { setupDhcpServer } from "./_dhcp-setup";
import {
  rowOperation,
  matchLeaseServer,
  leaseAddress,
  resolveLeaseAddress,
  leaseAddressCondition,
  interfaceCondition,
  interfaceNameError,
} from "./_row-operation";
import {
  printDhcpService,
  dhcpServerInput,
  printDhcp,
  dhcpPrintInput,
  addressPrintInput,
} from "./_terse";
import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import { addDhcpService, changeDhcpService, getDhcpService } from "./_dhcp-service";
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { missingAddressFields, routerOSVersion } from "../core/routeros-v6";
import {
  extractCreatedId,
  readBackUnavailable,
  looksLikeError,
  Cmd,
  quoted,
} from "../core/routeros";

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
      "Returns public details including the created server's `.id` and omits event scripts.\n\n" +
      'Notes:\n    lease_time: duration e.g. "1d", "12h", "30m", "1h30m"\n' +
      '    authoritative: "yes" | "no" | "after-2sec-delay" | "after-10sec-delay"',
    inputSchema: {
      copy_from: addSelectors.copy_from,
      add_dns_entries: z.boolean().optional(),
      add_dns_entries_suffix: z.string().trim().min(1).optional(),
      dhcp_option_set: z.string().trim().min(1).optional().describe(dhcpSetHint),
      address_lists: z.string().trim().min(1).optional(),
      use_reconfigure: z.boolean().optional(),
      allow_dual_stack_queue: z.boolean().optional(),
      parent_queue: z.string().trim().min(1).optional(),
      bootp_lease_time: dhcpBootpTime.optional(),
      dynamic_lease_identifiers: z.string().trim().min(1).optional(),
      insert_queue_before: z.string().trim().min(1).optional(),
      support_broadband_tr101: z.boolean().optional(),
      use_framed_as_classless: z.boolean().optional(),

      client_mac_limit: dhcpClientMacLimit.optional(),

      name: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("RouterOS generates a name if omitted. Required on copy."),
      interface: z.string(),
      lease_time: dhcpLeaseTime.optional(),
      address_pool: z.string().optional(),
      disabled: z.boolean().optional(),
      authoritative: Authoritative.optional(),
      delay_threshold: dhcpDelay.optional(),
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
      return addDhcpService("/ip dhcp-server", ctx, cmd, a, a.lease_script);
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
      "To configure the subnet/gateway/DNS parameters pushed to clients use `create_dhcp_network`; to configure the IP address ranges use `create_dhcp_pool`. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: dhcpServerInput,
    async handler(a, ctx) {
      return printDhcpService("/ip dhcp-server", a, ctx);
    },
  }),

  defineTool({
    name: "get_dhcp_server",
    title: "Get DHCP Server Details",
    annotations: READ,
    description:
      "Fetches public details for one IPv4 DHCP server by name. Omits the lease script and returns `.id`, bound interface, address-pool, lease-time, authoritative mode, and status flags. " +
      "Use `list_dhcp_servers` first to discover server names. " +
      "To create or update the subnet/gateway/DNS parameters this server advertises use `create_dhcp_network`; to create or update the IP pool range use `create_dhcp_pool`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting DHCP server details: name=${a.name}`);
      return getDhcpService("/ip dhcp-server", ctx, a.name);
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
      "On copy, omit lists to inherit or pass [] to clear. Set dns_none or ntp_none to true to suppress even router defaults, false to resume sending. Returns details for a new network or the verified ID for a copy.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ntp_none: z.boolean().optional(),

      network: dhcpSubnet,
      gateway: z
        .union([dhcpAddressList, z.array(z.ipv4())])
        .optional()
        .describe(
          "One gateway, comma-separated addresses, or a list of IPv4 gateways. Omit for no gateway or to inherit.",
        ),
      netmask: dhcpNetworkMask.optional(),
      dns_servers: z.array(z.ipv4()).optional(),
      domain: z.string().optional(),
      wins_servers: z.array(z.ipv4()).optional(),
      ntp_servers: z.array(z.ipv4()).optional(),
      dhcp_option: z.array(z.string().trim().min(1)).optional().describe(dhcpOptionHint),
      dhcp_option_set: z.string().trim().min(1).optional().describe(dhcpSetHint),
      cmr_none: z.boolean().optional(),
      cmr_server: z.ipv4().optional(),
      dns_none: z
        .boolean()
        .optional()
        .describe("Do not send any DNS server to clients (overrides dns_servers)"),
      next_server: z.ipv4().optional().describe("Next-server (siaddr) address for PXE/TFTP boot"),
      boot_file_name: z
        .string()
        .optional()
        .describe("Boot file name (option 67) for PXE/TFTP boot"),
      caps_manager: z
        .array(z.ipv4())
        .optional()
        .describe("CAPsMAN address(es) advertised to CAPs via DHCP"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating DHCP network: network=${a.network}, gateway=${a.gateway}`);

      const unsupported = missingAddressFields(
        "/ip/dhcp-server/network",
        await routerOSVersion(ctx.device),
      ).find((key) => a[key.replaceAll("-", "_") as keyof typeof a] !== undefined);
      if (unsupported) return `Error: This RouterOS version lacks ${unsupported} on DHCP networks.`;
      const network = dhcpNetworkPrefix(a.network)!;
      const builder = new Cmd("/ip dhcp-server network add").set("address", network);
      // An omitted list inherits the source row. An explicit empty list clears it.
      for (const [key, items] of [
        ["gateway", a.gateway],
        ["dns-server", a.dns_servers],
        ["wins-server", a.wins_servers],
        ["ntp-server", a.ntp_servers],
        ["caps-manager", a.caps_manager],
      ] as const) {
        if (items !== undefined) builder.set(key, Array.isArray(items) ? items.join(",") : items);
      }
      const assignment = await addDhcpAssignments(ctx, builder, "/ip dhcp-server network", a);
      if (assignment) return assignment;
      builder
        .opt("netmask", a.netmask)
        .opt("domain", a.domain)
        .bool("ntp-none", a.ntp_none)
        .bool("dns-none", a.dns_none)
        .bool("cmr-none", a.cmr_none)
        .opt("cmr-server", a.cmr_server)
        .opt("next-server", a.next_server)
        .opt("boot-file-name", a.boot_file_name)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/ip dhcp-server network", builder, ctx, a);
      const result = await executeMikrotikCommand(`:put [${builder.build()}]`, ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the DHCP network.";
      const id = extractCreatedId(result);
      const unconfirmed =
        "Error: DHCP network creation unconfirmed. Check the network list before retrying.";
      if (!id) return unconfirmed;
      const check = new Cmd("/ip dhcp-server network print detail where")
        .set(".id", id)
        .raw(`and address=${quoted(network)}`);
      const details = await executeMikrotikCommand(check.build(), ctx).catch(() => "");
      if (readBackUnavailable(details) || !details.split(/\s+/).includes(`address=${network}`))
        return `Error: DHCP network ${id} read-back unverified. Inspect the network list before retrying.`;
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
      return createPool(a, ctx);
    },
  }),

  defineTool({
    name: "remove_dhcp_server",
    title: "Remove DHCP Server Instance",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes an IPv4 DHCP server instance (`/ip dhcp-server remove`) by name — checks one stable ID and verifies its removal. " +
      "Does NOT remove the associated network entry (`/ip dhcp-server network`) or address pool (`/ip pool`); those must be removed separately. " +
      "Stops DHCP service on the bound interface immediately. " +
      "Use `list_dhcp_servers` to confirm the server name before removing.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing DHCP server: name=${a.name}`);

      return changeDhcpService("/ip dhcp-server", ctx, a.name, "remove");
    },
  }),
  defineTool({
    name: "list_dhcp_networks",
    title: "List IPv4 DHCP Networks",
    annotations: READ,
    description:
      "Read IPv4 DHCP subnet options, gateways, DNS and stable IDs from /ip dhcp-server network print. Optionally select an exact network prefix or gateway. Does not list leases or DHCP clients.",
    inputSchema: {
      network: dhcpSubnet.optional(),
      gateway: z.ipv4().optional(),
      print_mode: addressPrintInput.print_mode,
      show_ids: addressPrintInput.show_ids,
    },
    async handler(a, ctx) {
      const where = new Cmd("where");
      if (a.network) where.raw(`address=${quoted(dhcpNetworkPrefix(a.network)!)}`);
      if (a.network && a.gateway) where.raw("and");
      where.opt("gateway", a.gateway);
      return printDhcp("/ip dhcp-server network", where, a, ctx);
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
      const destination = await interfaceNameError(ctx, a.interface);
      if (destination) return destination;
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
        .raw(interfaceCondition(a.interface));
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
      if (a.interface !== undefined) {
        const destination = await interfaceNameError(ctx, a.interface);
        if (destination) return destination;
      }
      const row = new Cmd("/ip dhcp-server alert print count-only where").set(".id", a.id);
      const check = row.build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Row missing or inaccessible.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if (a.interface !== undefined) row.raw("and").raw(interfaceCondition(a.interface));
      if ((await executeMikrotikCommand(row.build(), ctx)).trim() !== "1")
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
      "Read leases by server, status, static/dynamic state, MAC or address. Omit server for every server. Use all for leases shared by all servers. By default returns stable IDs, lease status and addressing without client scripts.",
    inputSchema: {
      server: z.string().trim().min(1).optional(),
      address: leaseAddress.optional(),
      mac_address: z.mac().optional(),
      status: dhcpLeaseStatus.optional(),
      ...dhcpPrintInput,
    },
    async handler(a, ctx) {
      const where = matchLeaseServer(new Cmd("where"), a.server)
        .raw(a.address === undefined ? undefined : leaseAddressCondition(a.address))
        .opt("mac-address", a.mac_address)
        .opt("status", a.status)
        .bool("dynamic", a.dynamic)
        .bool("disabled", a.disabled);
      return printDhcp("/ip dhcp-server lease", where, a, ctx);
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
      agent_circuit_id: dhcpAgentId.optional(),
      agent_remote_id: dhcpAgentId.optional(),
      dhcp_option: z.string().optional().describe(`Comma-separated options. ${dhcpOptionHint}`),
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
      address: leaseAddress.optional(),
      mac_address: z.mac().optional(),
      lease_time: dhcpAllocationTime.optional(),
      rate_limit: z.string().trim().min(1).optional(),
      dhcp_option_set: z.string().trim().min(1).optional().describe(dhcpSetHint),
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
    async verify(a, id, ctx) {
      if (typeof a.address !== "string") return true;
      const check = new Cmd("/ip dhcp-server lease print count-only where")
        .set(".id", id)
        .raw("and !dynamic and")
        .raw(leaseAddressCondition(a.address));
      return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1";
    },
    async validate(a, _op, ctx) {
      const unset = Array.isArray(a.unset) ? a.unset.map((key) => key.replaceAll("_", "-")) : [];
      const unsupported = missingAddressFields(
        "/ip/dhcp-server/lease",
        await routerOSVersion(ctx.device),
      ).find((key) => a[key.replaceAll("-", "_")] !== undefined || unset.includes(key));
      if (unsupported) return `This RouterOS version lacks ${unsupported} on DHCP leases.`;
      if (typeof a.address === "string") {
        const address = await resolveLeaseAddress(ctx, a.address);
        if (!address) return "Use an IPv4 address or one existing address pool.";
        a.address = address;
      }
      for (const field of ["dhcp-option", "dhcp-option-set"]) {
        const key = field.replaceAll("-", "_");
        if (unset.includes(field)) {
          if (a[key] !== undefined) return "Cannot set and unset the same property.";
          a[key] = field === "dhcp-option" ? "" : "none";
          a.unset = (a.unset as string[]).filter((k) => k.replaceAll("_", "-") !== field);
        }
        if (a[key] === undefined) continue;
        const resolved = await resolveDhcpAssignment(
          ctx,
          dhcpAssignment("/ip/dhcp-server/lease", field)!,
          field,
          a[key],
        );
        if (!resolved) return `Cannot resolve ${field}. Use exact names or stable IDs.`;
        a[key] = resolved.ids;
      }
    },
  }),
];
