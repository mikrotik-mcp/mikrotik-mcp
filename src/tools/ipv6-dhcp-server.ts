/** DHCPv6 server, bindings and options — `/ipv6 dhcp-server`. */
import { addDhcpAssignments, dhcpOptionHint } from "./_dhcp-options";
import { addDhcpService, changeDhcpService, getDhcpService } from "./_dhcp-service";
import { z } from "zod";
import { addVerifiedRow, addSelectors, addWithDetails } from "./_create-rule";
import { resolveSingleRowId, rowId } from "./_row-operation";
import { printDhcpService, dhcpServerInput, printDhcp, dhcpPrintInput } from "./_terse";
import {
  dhcpIaid,
  dhcpAllocationTime,
  hostOrNetwork,
  dhcp6OptionCode,
  dhcpCodeNumber,
  dhcpDuid,
  dhcpIaType,
  dhcpBindingAddress,
  dhcpBindingStatus,
  dhcp6LeaseTime,
  routeDistance,
} from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { isRouterOS6Or7172, routerOSVersion } from "../core/routeros-v6";
import { WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { yesno, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

export const ipv6DhcpServerTools: ToolModule = [
  // ── Server ────────────────────────────────────────────────────────────────
  defineTool({
    name: "create_ipv6_dhcp_server",
    title: "Create IPv6 DHCP Server",
    annotations: WRITE,
    description:
      "Creates an IPv6 DHCPv6 server instance (`/ipv6 dhcp-server`) bound to a network interface, " +
      "delegating prefixes or addresses from a named IPv6 pool. " +
      "Use this to provision stateful DHCPv6 service on an interface. " +
      "For IPv4 DHCP use create_dhcp_server; for pinning a prefix to a known client by DUID use add_ipv6_dhcp_binding. " +
      "Returns public details including the created server's `.id` and omits event scripts.\n\n" +
      "Argument notes:\n" +
      "    Set prefix_pool for delegated prefixes. RouterOS 7 also supports address_pool for addresses. On RouterOS 6 use only prefix_pool, sent as address-pool.\n" +
      "    lease_time: RouterOS duration string e.g. '1d', '12h', '30m'.\n" +
      "    rapid_commit: enable 2-message (Solicit/Reply) exchange.\n" +
      "    preference: server preference (0-255) used in multi-server deployments.\n" +
      "    dhcp_option: ordered list of DHCPv6 options or option sets. Use stable IDs for shared names.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      prefix_pool: z.string().trim().min(1).optional(),
      use_reconfigure: z.boolean().optional(),
      address_lists: z.string().trim().min(1).optional(),
      insert_queue_before: z.string().trim().min(1).optional(),
      ignore_ia_na_bindings: z.boolean().optional(),

      name: z.string(),
      interface: z.string(),
      address_pool: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("IPv6 address pool. RouterOS defaults to static-only."),
      lease_time: dhcp6LeaseTime.optional(),
      binding_script: z.string().optional(),
      rapid_commit: z.boolean().optional(),
      dns_none: z.boolean().optional(),
      add_dns_entries: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ create AAAA DNS entries for client FQDNs"),
      add_dns_entries_suffix: z
        .string()
        .optional()
        .describe("Suffix for dynamically created DHCPv6 DNS entries"),
      preference: z.number().int().min(0).max(255).optional(),
      route_distance: routeDistance().optional(),
      use_radius: z
        .union([z.boolean(), z.enum(["yes", "no", "accounting"])])
        .optional()
        .describe("Use RADIUS for leases, or accounting for accounting only"),
      allow_dual_stack_queue: z
        .boolean()
        .optional()
        .describe("Share a simple queue with the client's IPv4 DHCP lease"),
      parent_queue: z
        .string()
        .optional()
        .describe("Parent queue for dynamically created simple queues"),
      dhcp_option: z
        .array(z.string().trim().min(1))
        .optional()
        .describe(`DHCPv6 options or option sets. ${dhcpOptionHint}`),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating DHCPv6 server: name=${a.name}, interface=${a.interface}`);
      // RouterOS 6 delegates prefixes through its single mandatory address-pool.
      const legacy = (await routerOSVersion(ctx.device))?.major === 6;
      if (legacy && a.prefix_pool && a.address_pool)
        return "Error: RouterOS 6 has a single prefix pool. Supply only prefix_pool.";
      const input = legacy
        ? {
            ...a,
            prefix_pool: undefined,
            address_pool:
              a.prefix_pool ?? a.address_pool ?? (a.copy_from ? undefined : "static-only"),
          }
        : a;
      const cmd = new Cmd("/ipv6 dhcp-server add")
        .set("name", a.name)
        .set("interface", a.interface)
        .opt("address-pool", input.address_pool)
        .opt("lease-time", a.lease_time)
        .opt("binding-script", a.binding_script)
        .bool("rapid-commit", a.rapid_commit)
        .bool("add-dns-entries", a.add_dns_entries)
        .bool("dns-none", a.dns_none)
        .opt("add-dns-entries-suffix", a.add_dns_entries_suffix)
        .opt("preference", a.preference)
        .opt("route-distance", a.route_distance)
        .opt("use-radius", typeof a.use_radius === "boolean" ? yesno(a.use_radius) : a.use_radius)
        .bool("allow-dual-stack-queue", a.allow_dual_stack_queue)
        .opt("parent-queue", a.parent_queue)
        .opt("prefix-pool", input.prefix_pool)
        .bool("use-reconfigure", a.use_reconfigure)
        .opt("address-lists", a.address_lists)
        .opt("insert-queue-before", a.insert_queue_before)
        .bool("ignore-ia-na-bindings", a.ignore_ia_na_bindings)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addDhcpService("/ipv6 dhcp-server", ctx, cmd, input, a.binding_script);
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_servers",
    title: "List IPv6 DHCP Servers",
    annotations: READ,
    description:
      "Lists all IPv6 DHCPv6 server instances (`/ipv6 dhcp-server`) configured on the device. " +
      "Use to discover which interfaces have DHCPv6 service, their associated pools, and enabled/invalid status. " +
      "For full detail on a single server use get_ipv6_dhcp_server; for client prefix assignments use list_ipv6_dhcp_bindings. " +
      "Returns all matching server entries; filterable by name, interface, disabled-only, or invalid-only. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: dhcpServerInput,
    async handler(a, ctx) {
      return printDhcpService("/ipv6 dhcp-server", a, ctx);
    },
  }),

  defineTool({
    name: "get_ipv6_dhcp_server",
    title: "Get IPv6 DHCP Server Details",
    annotations: READ,
    description:
      "Retrieves public configuration details for one named DHCPv6 server (`/ipv6 dhcp-server print detail`). " +
      "Includes pool settings and omits the binding script. " +
      "For all servers use list_ipv6_dhcp_servers; for client prefix assignments on this server use list_ipv6_dhcp_bindings. " +
      "Returns the server's detailed configuration or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting DHCPv6 server details: name=${a.name}`);
      return getDhcpService("/ipv6 dhcp-server", ctx, a.name);
    },
  }),

  defineTool({
    name: "remove_ipv6_dhcp_server",
    title: "Remove IPv6 DHCP Server",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a named IPv6 DHCPv6 server instance (`/ipv6 dhcp-server remove`) after confirming it exists. " +
      "Removing the server stops DHCPv6 service on the bound interface but does not automatically remove its bindings or option definitions. " +
      "For removing static/dynamic prefix assignments use remove_ipv6_dhcp_binding; for removing option definitions use remove_ipv6_dhcp_option. " +
      "Returns a success or not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing DHCPv6 server: name=${a.name}`);
      return changeDhcpService("/ipv6 dhcp-server", ctx, a.name, "remove");
    },
  }),

  // ── Bindings (static prefix delegation) ─────────────────────────────────────
  defineTool({
    name: "add_ipv6_dhcp_binding",
    title: "Add IPv6 DHCP Server Binding",
    annotations: WRITE,
    description:
      "Creates a static IPv6 DHCPv6 server binding (`/ipv6 dhcp-server binding add`) that pins a delegated prefix " +
      "or specific IPv6 address to a client identified by its DUID and IAID. " +
      "Use to ensure a known client always receives the same prefix/address assignment. " +
      "The binding references a server created by create_ipv6_dhcp_server; for viewing all bindings use list_ipv6_dhcp_bindings. " +
      "Returns the created binding's detail or a completion notice.\n\n" +
      "Argument notes:\n" +
      "    duid: client DHCP Unique Identifier (required) — the binding matches on this.\n" +
      "    prefix: delegated prefix e.g. '2001:db8:1::/64'.\n" +
      "    address: specific IPv6 address to assign (alternative to prefix).\n" +
      "    iaid: Required unless inherited from copy_from. Accepts decimal or 0x-prefixed values.\n" +
      "    server: target DHCPv6 server name, or 'all' to match any server.\n" +
      "    life_time: RouterOS duration string e.g. '1d', '12h'.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      address_lists: z.string().trim().min(1).optional(),
      dhcp_option: z
        .string()
        .optional()
        .describe(`Comma-separated DHCPv6 options or sets. ${dhcpOptionHint}`),
      insert_queue_before: z.string().trim().min(1).optional(),
      parent_queue: z.string().trim().min(1).optional(),
      queue_type: z.string().trim().min(1).optional(),
      rate_limit: z.string().trim().min(1).optional(),
      allow_dual_stack_queue: z.boolean().optional(),

      address: hostOrNetwork(6).optional().describe("Assigned IPv6 address or aligned prefix"),
      ia_type: z.enum(["na", "pd"]).optional(),
      prefix_pool: z.string().trim().min(1).optional(),
      prefix: hostOrNetwork(6).optional().describe("Delegated prefix, e.g. '2001:db8:1::/64'"),
      duid: dhcpDuid.describe("Client DUID in 0x-prefixed hexadecimal octets"),
      iaid: dhcpIaid.optional().describe("Identity association ID. Required unless copying."),
      server: z.string().optional().describe("DHCPv6 server name, or 'all'"),
      life_time: dhcpAllocationTime.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.prefix !== undefined && (a.address !== undefined || a.ia_type === "na"))
        return "Error: Use prefix for prefix delegation or address for an address binding.";
      if (a.iaid === undefined && !a.copy_from)
        return "Error: Supply the client IAID together with its DUID.";
      const host = a.address?.split("/")[0];
      const single =
        host &&
        z.ipv6().safeParse(host).success &&
        (a.address === host || a.address === `${host}/128`);
      if (a.ia_type === "na" && a.address && !single)
        return "Error: An IA_NA binding needs a host or /128.";
      const iaType = a.prefix !== undefined ? "pd" : (a.ia_type ?? (single ? "na" : undefined));
      const version = await routerOSVersion(ctx.device);
      if (version?.major === 6 && iaType === "na")
        return "Error: RouterOS 6 supports DHCPv6 prefix delegation only.";
      if (version?.major === 6 && (a.queue_type || a.parent_queue))
        return "Error: RouterOS 6 lacks queue-type and parent-queue on DHCPv6 bindings.";
      // Older builds require a pool even when the operator supplies a fixed prefix.
      const fixed = !a.copy_from && (a.prefix || a.address) && isRouterOS6Or7172(version);
      ctx.info(`Adding DHCPv6 binding: duid=${a.duid}`);
      const cmd = new Cmd("/ipv6 dhcp-server binding add")
        .opt("address", a.prefix ?? a.address)
        .opt("ia-type", version?.major === 6 ? undefined : iaType)
        .opt("prefix-pool", a.prefix_pool ?? (fixed ? "static-only" : undefined))
        .set("duid", a.duid)
        .opt("iaid", a.iaid)
        .opt("server", a.server)
        .opt("address-lists", a.address_lists)
        .opt("insert-queue-before", a.insert_queue_before)
        .opt("parent-queue", a.parent_queue)
        .opt("queue-type", a.queue_type)
        .opt("rate-limit", a.rate_limit)
        .bool("allow-dual-stack-queue", a.allow_dual_stack_queue)
        .opt("life-time", a.life_time)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .opt("copy-from", a.copy_from);
      if (
        a.copy_from &&
        !(await resolveSingleRowId(
          "/ipv6 dhcp-server binding",
          "duid",
          undefined,
          a.copy_from,
          ctx,
        ))
      )
        return "Error: Binding source unavailable.";
      const assignment = await addDhcpAssignments(ctx, cmd, "/ipv6 dhcp-server binding", a);
      if (assignment) return assignment;
      return addWithDetails("/ipv6 dhcp-server binding", cmd, "DHCPv6 binding", ctx);
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_bindings",
    title: "List IPv6 DHCP Server Bindings",
    annotations: READ,
    description:
      "Lists IPv6 DHCPv6 server bindings (`/ipv6 dhcp-server binding`) — both static (manually created via add_ipv6_dhcp_binding) " +
      "and dynamic (auto-leased) client prefix/address assignments. " +
      "Use to audit which clients have received delegated prefixes and inspect DUID-to-prefix mappings. " +
      "For server configuration detail use get_ipv6_dhcp_server; to delete a binding use remove_ipv6_dhcp_binding. " +
      "Use duid and iaid together for an exact association. Use duid_filter alone for a pattern.",
    inputSchema: {
      server_filter: z.string().optional(),
      duid_filter: z.string().optional(),
      dynamic_only: z.boolean().default(false),
      duid: dhcpDuid.optional().describe("Exact DUID including the 0x prefix. Omit duid_filter."),
      iaid: dhcpIaid.optional(),
      ia_type: dhcpIaType.optional(),
      address: dhcpBindingAddress.optional(),
      status: dhcpBindingStatus.optional(),
      ...dhcpPrintInput,
    },
    async handler(a, ctx) {
      ctx.info("Listing DHCPv6 bindings");
      if (a.duid && a.duid_filter) return "Error: Choose duid or duid_filter.";
      if (a.dynamic_only && a.dynamic === false)
        return "Error: dynamic_only conflicts with dynamic=false.";
      const pdOnly = a.ia_type && (await routerOSVersion(ctx.device))?.major === 6;
      if (pdOnly && a.ia_type === "na")
        return "Error: RouterOS 6 supports DHCPv6 prefix delegation only.";
      const where = new Cmd("where");
      if (a.server_filter) where.raw(`server=${quoted(a.server_filter)}`);
      if (a.duid_filter) where.raw(`duid~${quoted(a.duid_filter)}`);
      where
        .opt("duid", a.duid)
        .opt("iaid", a.iaid)
        .opt("ia-type", pdOnly ? undefined : a.ia_type)
        .opt("address", a.address)
        .opt("status", a.status)
        .bool("dynamic", a.dynamic_only ? true : a.dynamic)
        .bool("disabled", a.disabled);
      return printDhcp("/ipv6 dhcp-server binding", where, a, ctx);
    },
  }),

  defineTool({
    name: "remove_ipv6_dhcp_binding",
    title: "Remove IPv6 DHCP Server Binding",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv6 DHCPv6 server binding (`/ipv6 dhcp-server binding remove`) identified by its RouterOS `.id` or by its client DUID. " +
      "Use to revoke a static prefix assignment or clear a stale dynamic lease. " +
      "The `.id` comes from list_ipv6_dhcp_bindings; supply either `.id` (e.g. '*1') or a DUID string — use an ID if the client has multiple bindings. " +
      "To remove the server itself use remove_ipv6_dhcp_server. " +
      "Returns a success or not-found message.",
    inputSchema: {
      binding_id: z.string().describe("RouterOS .id (e.g. '*1') or the DUID"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing DHCPv6 binding: binding_id=${a.binding_id}`);
      const menu = "/ipv6 dhcp-server binding";
      const byId = rowId.safeParse(a.binding_id).success;
      const id = await resolveSingleRowId(
        menu,
        "duid",
        byId ? undefined : a.binding_id,
        byId ? a.binding_id : undefined,
        ctx,
      );
      if (!id)
        return "Error: Expected exactly one DHCPv6 binding. List bindings and use a stable .id.";
      const result = await executeMikrotikCommand(
        new Cmd(`${menu} remove`).set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove DHCPv6 binding: ${result}`;
      return `DHCPv6 binding '${a.binding_id}' removed successfully.`;
    },
  }),

  // ── Options ─────────────────────────────────────────────────────────────────
  defineTool({
    name: "add_ipv6_dhcp_option",
    title: "Add IPv6 DHCP Server Option",
    annotations: WRITE,
    description:
      "Defines a named custom IPv6 DHCPv6 option (`/ipv6 dhcp-server option add`) by numeric option code and value. " +
      "Use to configure vendor-specific or non-standard DHCPv6 options that can then be referenced by name in create_ipv6_dhcp_server via the `dhcp_option` field. " +
      "For viewing existing options use list_ipv6_dhcp_options; to delete one use remove_ipv6_dhcp_option. " +
      "Returns the created option's detail or a completion notice.\n\n" +
      "Argument notes:\n" +
      "    code: 1..65535 (e.g. 23 for DNS servers). Omit only when copying to inherit the source code.\n" +
      "    value: use '0x...' for raw hex. Pass an empty string to clear a copied value.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().trim().min(1),
      code: dhcp6OptionCode
        .optional()
        .describe("Use 1..65535 in decimal, scaled or hex notation. Required unless copying."),
      value: z.string().optional().describe("Option value (use '0x...' for raw hex)"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.code === undefined && !a.copy_from)
        return "Error: Supply a DHCPv6 option code or copy_from.";
      if (a.comment !== undefined && (await routerOSVersion(ctx.device))?.major === 6)
        return "Error: RouterOS 6 has no DHCPv6 option comment.";
      const path = "/ipv6 dhcp-server option";
      const code = a.code === undefined ? undefined : dhcpCodeNumber(a.code);
      const cmd = new Cmd(`${path} add`).set("name", a.name).opt("code", code);
      if (a.value !== undefined) cmd.set("value", a.value);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.copy_from) return addVerifiedRow(path, cmd, ctx, a);
      return addWithDetails(path, cmd, "DHCPv6 option", ctx, (check) => {
        check
          .raw(`and name=${quoted(a.name)}`)
          .raw("and")
          .set("code", code!);
      });
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_options",
    title: "List IPv6 DHCP Server Options",
    annotations: READ,
    description:
      "Lists all named custom IPv6 DHCPv6 option definitions (`/ipv6 dhcp-server option`) on the device. " +
      "Use to audit available option codes and values before referencing them in DHCPv6 server configurations via the `dhcp_option` field of create_ipv6_dhcp_server. " +
      "To add a new option use add_ipv6_dhcp_option; to delete one use remove_ipv6_dhcp_option. " +
      "Returns all matching option definitions; filterable by name substring.",
    inputSchema: { name_filter: z.string().optional() },
    async handler(a, ctx) {
      ctx.info("Listing DHCPv6 options");
      const cmd = new Cmd("/ipv6 dhcp-server option print");
      if (a.name_filter)
        cmd.raw(`where ([:typeof [:find $"name" ${quoted(a.name_filter)}]]="num")`);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Unable to read DHCPv6 options.";
      return isEmpty(result)
        ? "No DHCPv6 options found matching the criteria."
        : `DHCPV6 OPTIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_ipv6_dhcp_option",
    title: "Remove IPv6 DHCP Server Option",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a named custom IPv6 DHCPv6 option definition (`/ipv6 dhcp-server option remove`) after confirming it exists. " +
      "Note: removing an option that is still referenced by an active server's `dhcp_option` list will affect that server's advertised options. " +
      "For listing existing options use list_ipv6_dhcp_options; to add options use add_ipv6_dhcp_option. " +
      "Returns a success or not-found message.",
    inputSchema: { name: z.string().min(1) },
    async handler(a, ctx) {
      const path = "/ipv6 dhcp-server option";
      const id = await resolveSingleRowId(path, "name", a.name, undefined, ctx);
      if (!id) return "Error: DHCPv6 option not found or not uniquely identified.";
      const remove = new Cmd(`${path} remove`).set("numbers", id);
      const result = await executeMikrotikCommand(remove.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected DHCPv6 option removal.";
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: DHCPv6 option removal unconfirmed. Inspect the option list before retrying.";
      return `DHCPv6 option '${a.name}' removed successfully.`;
    },
  }),
];
