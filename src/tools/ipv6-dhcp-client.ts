/** DHCPv6 client — `/ipv6 dhcp-client`. */
import { z } from "zod";
import { addSelectors } from "./_create-rule";
import { copyDhcpRow } from "./_checked-write";
import { routeDistance } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
  extractCreatedId,
  readBackUnavailable,
} from "../core/routeros";
import { tableQueryFields, rowId } from "../core/routeros-menus";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { resolveSingleRowId } from "./_row-operation";
import type { ToolContext } from "../core/context";

const menu = "/ipv6 dhcp-client";
const clientId = z
  .string()
  .trim()
  .min(1)
  .describe("Stable .id such as *A or exact interface name. ID syntax always addresses the row.");
const fields = `comment,${tableQueryFields["/ipv6/dhcp-client"]}`;
async function readClients(ctx: ToolContext, where: string, detail = false) {
  const legacy = await isRouterOS6(ctx);
  const print = new Cmd(
    detail ? "/ipv6 dhcp-client print detail show-ids" : "/ipv6 dhcp-client print show-ids",
  );
  if (!legacy) print.set("proplist", fields);
  const cmd = print.raw(where.trim()).build();
  return executeMikrotikCommand(legacy ? legacyPrint(cmd, `.id,${fields}`) : cmd, ctx);
}

async function changeClient(ctx: ToolContext, target: string, op: "renew" | "release" | "remove") {
  const byId = rowId.test(target);
  const id = await resolveSingleRowId(
    menu,
    "interface",
    byId ? undefined : target,
    byId ? target : undefined,
    ctx,
  );
  if (!id) return "Error: DHCPv6 client not found or selector ambiguous.";
  const cmd = new Cmd(`${menu} ${op}`).set("numbers", id);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result)) return `Failed to ${op} DHCPv6 client: ${result}`;
  if (op === "remove") {
    const verify = new Cmd("/ipv6 dhcp-client print count-only where").set(".id", id);
    if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "0")
      return "Error: DHCPv6 client removal unverified. Inspect the client before retrying.";
  }
  const outcome = { renew: "renew requested", release: "released", remove: "removed successfully" };
  return `DHCPv6 client '${id}' ${outcome[op]}.`;
}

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
      custom_iana_id: z.string().trim().min(1).optional(),
      custom_iapd_id: z.string().trim().min(1).optional(),

      interface: z.string().trim().min(1),
      request: Request.optional().describe(
        "Defaults to prefix on new clients. Copies inherit request and pool_name.",
      ),
      pool_name: z
        .string()
        .optional()
        .describe("Required for prefix delegation. Use request=address or info to omit the pool."),
      pool_prefix_length: z
        .number()
        .int()
        .min(1)
        .max(128)
        .optional()
        .describe("Prefix length carved from the delegated pool, e.g. 64"),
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
      if (a.copy_from) return copyDhcpRow("/ipv6 dhcp-client", cmd, ctx, a, a.script);
      const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
      if (looksLikeError(result))
        return a.script
          ? "Failed to add DHCPv6 client. Check the script and client settings."
          : `Failed to add DHCPv6 client: ${result}`;
      const id = extractCreatedId(result);
      if (!id) return "DHCPv6 client creation unverified. Inspect the interface before retrying.";
      const filter = new Cmd("where").set(".id", id).raw("and").set("interface", a.interface);
      const details = await readClients(ctx, filter.build(), true).catch(() => "");
      return readBackUnavailable(details)
        ? `DHCPv6 client ${id} added but read-back unverified. Do not retry creation.`
        : `DHCPv6 client added successfully (.id=${id}):\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_clients",
    title: "List IPv6 DHCP Clients",
    annotations: READ,
    description:
      "Lists all IPv6 DHCP clients (`/ipv6 dhcp-client`) configured on the router — each entry is an interface on which the router requests an IPv6 address or delegated prefix from an upstream DHCPv6 server. " +
      "Supports filtering by interface name, status (e.g. 'bound', 'searching', 'stopped'), disabled state, or invalid state. " +
      "Returns all matching client entries with current status and lease/prefix info.",
    inputSchema: {
      interface_filter: z.string().optional(),
      status_filter: z
        .string()
        .optional()
        .describe("Match status, e.g. 'bound', 'searching', 'stopped'"),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing DHCPv6 clients");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.status_filter) filters.push(`status=${quoted(a.status_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");

      const result = await readClients(ctx, whereClause(filters));
      return isEmpty(result)
        ? "No DHCPv6 clients found matching the criteria."
        : `DHCPV6 CLIENTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ipv6_dhcp_client",
    title: "Get IPv6 DHCP Client Details",
    annotations: READ,
    description:
      "Fetches full detail for a single IPv6 DHCP client (`/ipv6 dhcp-client print detail`) by its `.id` (e.g. '*1') or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "Returns public details including status, assigned address and delegated prefix. Omits scripts and reconfiguration keys.",
    inputSchema: {
      client_id: clientId,
    },
    async handler(a, ctx) {
      ctx.info(`Getting DHCPv6 client details: client_id=${a.client_id}`);
      const filter = new Cmd("where").set(
        rowId.test(a.client_id) ? ".id" : "interface",
        a.client_id,
      );
      const result = await readClients(ctx, filter.build(), true);
      return isEmpty(result)
        ? `DHCPv6 client '${a.client_id}' not found.`
        : `DHCPV6 CLIENT DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "release_ipv6_dhcp_client",
    title: "Release IPv6 DHCP Client Lease",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Releases the current IPv6 DHCP address/prefix lease for a client (`/ipv6 dhcp-client release`) identified by `.id` or interface name — the `.id` is available from list_ipv6_dhcp_clients. " +
      "Causes the client to stop using the assigned address or delegated prefix and notify the server. " +
      "To immediately re-acquire a lease use renew_ipv6_dhcp_client instead.",
    inputSchema: { client_id: clientId },
    async handler(a, ctx) {
      return changeClient(ctx, a.client_id, "release");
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
      return changeClient(ctx, a.client_id, "renew");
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
      return changeClient(ctx, a.client_id, "remove");
    },
  }),
];
