/** Static and dynamic IPv6 neighbors on RouterOS links. */
import { z } from "zod";
import { bridgeHostMac } from "../core/schema";
import { getInterfaceAddress, removeInterfaceAddress, interfaceCondition } from "./_row-operation";
import { bridgePrintInput, nativeFlag, pushFlag, printInventory } from "./_terse";
import { READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { quoted } from "../core/routeros";
import { missingAddressFields, routerOSVersion } from "../core/routeros-v6";

export const ipv6NeighborTools: ToolModule = [
  defineTool({
    name: "list_ipv6_neighbors",
    title: "List IPv6 Neighbor Cache Entries",
    annotations: READ,
    description:
      "List IPv6 neighbor cache entries (`/ipv6 neighbor`) — the IPv6 equivalent of the ARP table, " +
      "including static entries and dynamic neighbors. Use show_ids for stable IDs. Inspect which IPv6 addresses " +
      "are reachable on each interface and what MAC they map to. " +
      "This tool covers only IPv6 neighbor cache (ND) entries; for IPv6 routing entries use list_ipv6_routes. " +
      "Returns each entry's address, mac-address, interface, status, and router flag. " +
      "Optional filters: interface_filter (exact interface name), address_filter (regex match on IPv6 address), " +
      "mac_filter (regex match on MAC), status_filter (e.g. 'reachable', 'stale', 'delay', 'probe'), " +
      "router_only=true to show only entries flagged as routers.",
    inputSchema: {
      print_mode: bridgePrintInput.print_mode,
      show_ids: bridgePrintInput.show_ids,
      interface_filter: z.string().min(1).optional().describe("Exact interface name."),
      vrf: z.string().min(1).optional().describe("Exact VRF name."),
      exact_address: z.ipv6().optional().describe("Exact IPv6 address. Omit address_filter."),
      exact_mac: bridgeHostMac.optional().describe("Exact MAC. Omit mac_filter."),
      disabled: nativeFlag,
      dynamic: nativeFlag,
      router: nativeFlag,
      address_filter: z.string().optional(),
      mac_filter: z.string().optional(),
      status_filter: z
        .string()
        .optional()
        .describe("Match status, e.g. 'reachable', 'stale', 'delay', 'probe'"),
      router_only: z.boolean().default(false).describe("Only entries flagged as routers"),
    },
    async handler(a, ctx) {
      if (a.exact_address && a.address_filter)
        return "Error: Choose exact_address or address_filter.";
      if (a.exact_mac && a.mac_filter) return "Error: Choose exact_mac or mac_filter.";
      if (a.router_only && a.router !== undefined) return "Error: Choose router or router_only.";
      if (a.vrf || a.disabled !== undefined || a.dynamic !== undefined) {
        const missing = missingAddressFields("/ipv6/neighbor", await routerOSVersion(ctx.device));
        if (missing.length)
          return "Error: This RouterOS version lacks vrf, dynamic and disabled on IPv6 neighbors.";
      }
      const filters: string[] = [];
      if (a.interface_filter) filters.push(interfaceCondition(a.interface_filter));
      if (a.vrf) filters.push(interfaceCondition(a.vrf, "=", "vrf"));
      if (a.exact_address) filters.push(`address=${quoted(a.exact_address)}`);
      if (a.exact_mac) filters.push(`mac-address=${quoted(a.exact_mac)}`);
      if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);
      if (a.mac_filter) filters.push(`mac-address~${quoted(a.mac_filter)}`);
      if (a.status_filter !== undefined) filters.push(`status=${quoted(a.status_filter)}`);
      pushFlag(filters, "router", a.router_only ? "yes" : a.router);
      pushFlag(filters, "disabled", a.disabled);
      pushFlag(filters, "dynamic", a.dynamic);
      return printInventory("/ipv6 neighbor", filters, a, ctx);
    },
  }),

  defineTool({
    name: "get_ipv6_neighbor",
    title: "Get IPv6 Neighbor Cache Entry Detail",
    annotations: READ,
    description:
      "Retrieve full detail for a single IPv6 neighbor cache entry (`/ipv6 neighbor print detail`) " +
      "by its RouterOS `.id` or by IPv6 address — requires a unique match. " +
      "Use this when you already know which entry you need and want its complete fields " +
      "(address, mac-address, interface, status, router flag). " +
      "To browse all entries or search by interface/status use list_ipv6_neighbors. " +
      "The neighbor_id argument accepts either a RouterOS .id (e.g. '*1', obtained from list_ipv6_neighbors) " +
      "or a full IPv6 address string.",
    inputSchema: {
      interface: z
        .string()
        .min(1)
        .optional()
        .describe("Exact link name when an address appears on more than one interface."),
      neighbor_id: z.string().describe("RouterOS .id (e.g. '*1') or the IPv6 address"),
    },
    async handler(a, ctx) {
      return getInterfaceAddress("/ipv6 neighbor", a.neighbor_id, ctx, a.interface);
    },
  }),

  defineTool({
    name: "remove_ipv6_neighbor",
    title: "Flush IPv6 Neighbor Cache Entry",
    annotations: DESTRUCTIVE,
    description:
      "Flush (remove) a single IPv6 neighbor cache entry (`/ipv6 neighbor remove`) by its RouterOS `.id` " +
      "or by IPv6 address — requires one unique row and verifies its removal by ID. " +
      "Use this to clear a stale or incorrect ND-learned address-to-MAC binding so the router " +
      "re-probes and re-learns the correct mapping. Dynamic entries can be re-learned " +
      "by Neighbor Discovery once traffic resumes. " +
      "To look up the `.id` or address of the entry to flush, use list_ipv6_neighbors or get_ipv6_neighbor first. " +
      "Removing a static entry deletes its configuration. This does not change routes " +
      "or IPv6 addresses assigned to interfaces (use the IPv6 address tools).",
    inputSchema: {
      interface: z
        .string()
        .min(1)
        .optional()
        .describe("Exact link name when an address appears on more than one interface."),
      neighbor_id: z.string().describe("RouterOS .id (e.g. '*1') or the IPv6 address"),
    },
    async handler(a, ctx) {
      return removeInterfaceAddress("/ipv6 neighbor", a.neighbor_id, ctx, a.interface);
    },
  }),
];
