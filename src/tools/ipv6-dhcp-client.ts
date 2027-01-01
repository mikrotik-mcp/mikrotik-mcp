/** DHCPv6 client — `/ipv6 dhcp-client`. */
import { addDhcpService, changeDhcpService, getDhcpService } from "./_dhcp-service";
import { z } from "zod";
import { printDhcpService, dhcpClientInput } from "./_terse";
import { addSelectors } from "./_create-rule";
import { missingAddressFields, routerOSVersion } from "../core/routeros-v6";
import { dhcpCustomId, dhcp6ClientStatus, dhcp6PoolLength, routeDistance } from "../core/schema";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd } from "../core/routeros";
const menu = "/ipv6 dhcp-client";
const clientId = z
  .string()
  .trim()
  .min(1)
  .describe("Stable .id such as *A or exact interface name. ID syntax always addresses the row.");
const Request = z.enum(["address", "prefix", "address,prefix", "prefix,address", "info"]);
const AddDefaultRoute = z.enum(["yes", "no"]);

export const ipv6DhcpClientTools: ToolModule = [
  defineTool({
    name: "add_ipv6_dhcp_client",
    title: "Add IPv6 DHCP Client",
    annotations: WRITE,
    description:
      "Adds an IPv6 DHCP client (`/ipv6 dhcp-client`) on a named interface so the router can request an IPv6 address and/or delegated prefix from an upstream DHCPv6 server (e.g. an ISP). " +
      "Use when the router is the DHCP *client*, not the server — for serving IPv6 addresses to downstream hosts use the DHCPv6 server tools. " +
      "Returns the new client's public details including its `.id` (use that `.id` in get_ipv6_dhcp_client, release_ipv6_dhcp_client, renew_ipv6_dhcp_client, or remove_ipv6_dhcp_client).\n\n" +
      "Notes:\n" +
      "    request: what to ask the server for — 'address', 'prefix', or 'address,prefix' (both), or 'info' for settings only.\n" +
      "    pool_name: required when requesting a prefix (the default). The delegated prefix is exposed\n" +
      "        as this IPv6 pool (used by '/ipv6 address from-pool').\n" +
      "    pool_prefix_length: per-interface prefix length carved from the pool,\n" +
      "        e.g. 64.\n" +
      "    prefix_hint: hint the desired delegated prefix, e.g. '::/56'.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      accept_prefix_without_address: z.boolean().optional(),

      default_route_tables: z.string().trim().min(1).optional(),
      prefix_address_lists: z.string().trim().min(1).optional(),
      validate_server_duid: z.boolean().optional(),
      allow_reconfigure: z.boolean().optional(),
      check_gateway: z.enum(["none", "arp", "ping", "bfd"]).optional(),
      custom_iana_id: dhcpCustomId.optional(),
      custom_iapd_id: dhcpCustomId.optional(),

      interface: z.string().trim().min(1),
      request: Request.optional().describe(
        "Defaults to prefix on new clients. Copies inherit request and pool_name.",
      ),
      pool_name: z
        .string()
        .optional()
        .describe("Required for prefix delegation. Use request=address or info to omit the pool."),
      pool_prefix_length: dhcp6PoolLength.optional(),
      prefix_hint: z
        .string()
        .optional()
        .describe("Hint the desired delegated prefix, e.g. '::/56'"),
      add_default_route: AddDefaultRoute.optional(),
      default_route_distance: routeDistance().optional(),
      use_peer_dns: z.boolean().optional(),
      rapid_commit: z.boolean().optional(),
      dhcp_options: z.string().optional().describe("Comma-separated custom DHCP option names"),
      use_interface_duid: z
        .boolean()
        .optional()
        .describe("Use the interface MAC address to generate the DUID instead of the system DUID"),
      custom_duid: z
        .string()
        .optional()
        .describe("Override the DUID with a custom hex value, e.g. '0x00010001...'"),
      script: z
        .string()
        .optional()
        .describe("RouterOS script run on lease bind/release/renew events"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const request = a.request ?? (a.copy_from ? undefined : "prefix");
      if (request?.includes("prefix") && !a.pool_name?.trim() && !a.copy_from)
        return "Error: pool_name is required when request includes prefix.";
      const version = await routerOSVersion(ctx.device);
      const unsupported = missingAddressFields("/ipv6/dhcp-client", version).find(
        (field) => a[field.replaceAll("-", "_") as keyof typeof a] !== undefined,
      );
      if (unsupported)
        return `Error: RouterOS ${version?.major === 6 ? "6" : "7.17.2"} lacks ${unsupported} on ${menu}.`;
      ctx.info(`Adding DHCPv6 client: interface=${a.interface}`);
      const cmd = new Cmd("/ipv6 dhcp-client add")
        .set("interface", a.interface)
        .opt("request", request)
        .opt("pool-name", a.pool_name)
        .opt("pool-prefix-length", a.pool_prefix_length)
        .opt("prefix-hint", a.prefix_hint)
        .opt("add-default-route", a.add_default_route)
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns)
        .bool("rapid-commit", a.rapid_commit)
        .opt("dhcp-options", a.dhcp_options)
        .bool("accept-prefix-without-address", a.accept_prefix_without_address)
        .bool("use-interface-duid", a.use_interface_duid)
        .opt("custom-duid", a.custom_duid)
        .opt("script", a.script)
        .opt("default-route-tables", a.default_route_tables)
        .opt("prefix-address-lists", a.prefix_address_lists)
        .bool("validate-server-duid", a.validate_server_duid)
        .bool("allow-reconfigure", a.allow_reconfigure)
        .opt("check-gateway", a.check_gateway)
        .opt("custom-iana-id", a.custom_iana_id)
        .opt("custom-iapd-id", a.custom_iapd_id)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addDhcpService(menu, ctx, cmd, a, a.script);
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_clients",
    title: "List IPv6 DHCP Clients",
    annotations: READ,
    description:
      "Lists all IPv6 DHCP clients (`/ipv6 dhcp-client`) configured on the router — each entry is an interface on which the router requests an IPv6 address or delegated prefix from an upstream DHCPv6 server. " +
      "Supports filtering by interface name, status (e.g. 'bound', 'searching', 'stopped'), disabled state, or invalid state. " +
      "Returns all matching client entries with current status and lease/prefix info. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: {
      ...dhcpClientInput,
      status_filter: dhcp6ClientStatus.optional(),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      return printDhcpService("/ipv6 dhcp-client", a, ctx);
    },
  }),

  defineTool({
    name: "get_ipv6_dhcp_client",
    title: "Get IPv6 DHCP Client Details",
    annotations: READ,
    description:
      "Fetches public detail for a single IPv6 DHCP client (`/ipv6 dhcp-client print detail`) by its `.id` (e.g. '*1') or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "Returns public details including status, assigned address and delegated prefix. Omits scripts and reconfiguration keys.",
    inputSchema: {
      client_id: clientId,
    },
    async handler(a, ctx) {
      ctx.info(`Getting DHCPv6 client details: client_id=${a.client_id}`);
      return getDhcpService(menu, ctx, a.client_id);
    },
  }),

  defineTool({
    name: "release_ipv6_dhcp_client",
    title: "Release IPv6 DHCP Client Lease",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Releases the current IPv6 DHCP address/prefix lease for a client (`/ipv6 dhcp-client release`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "The client gives up its assigned addresses and prefixes, notifies the server and starts soliciting again. This can interrupt connectivity. Use renew_ipv6_dhcp_client to refresh the assignment in place.",
    inputSchema: { client_id: clientId },
    async handler(a, ctx) {
      return changeDhcpService(menu, ctx, a.client_id, "release");
    },
  }),

  defineTool({
    name: "renew_ipv6_dhcp_client",
    title: "Renew IPv6 DHCP Client Lease",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Renews the IPv6 DHCP address/prefix lease for a client (`/ipv6 dhcp-client renew`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "Sends a DHCPv6 RENEW message to refresh the assignment without releasing it first. " +
      "To give up the lease first use release_ipv6_dhcp_client.",
    inputSchema: { client_id: clientId },
    async handler(a, ctx) {
      return changeDhcpService(menu, ctx, a.client_id, "renew");
    },
  }),

  defineTool({
    name: "remove_ipv6_dhcp_client",
    title: "Remove IPv6 DHCP Client",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv6 DHCP client entry (`/ipv6 dhcp-client remove`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "After removal the router will no longer request IPv6 address or prefix on that interface. " +
      "Confirms existence before attempting removal and returns an error if the client is not found.",
    inputSchema: { client_id: clientId },
    async handler(a, ctx) {
      return changeDhcpService(menu, ctx, a.client_id, "remove");
    },
  }),
];
