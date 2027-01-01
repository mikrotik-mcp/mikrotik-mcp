/** IP addresses — `/ip address`. */
import { ipv4Netmask, unsetProperties } from "../core/schema";
import { z } from "zod";
import { addressFilters, printAddresses } from "./_terse";
import { addSelectors, addInterfaceAddress } from "./_create-rule";
import {
  ipv4NetworkError,
  effectiveCidr,
  getInterfaceAddress,
  addressLiteral,
  removeInterfaceAddress,
  resolveAddressId,
  interfaceNameError,
  interfaceCondition,
} from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { printWithRowIds } from "../core/routeros-v6";
import { looksLikeError, Cmd, readBackUnavailable } from "../core/routeros";
import { findAddressConflicts, copyAddressCidr } from "../utils/ip-overlap";

export const ipAddressTools: ToolModule = [
  defineTool({
    name: "add_ip_address",
    title: "Add IPv4 Address to Interface",
    annotations: WRITE,
    description:
      "Assigns an IPv4 address to an interface (`/ip address add`). Use this to add a CIDR" +
      " address (e.g. '192.168.1.1/24') as the router's own address on a network segment —" +
      " sets the interface's local address, optional network, and broadcast. For IPv6 use" +
      " add_ipv6_address. Before creating, this checks the existing `/ip address` list and" +
      " REFUSES to add an address that duplicates or overlaps an already-assigned subnet," +
      " returning the conflicting entries so you can pick a non-overlapping address. To" +
      " intentionally add an overlapping/secondary address, set `allow_overlap: true`." +
      " Use the complete interface name. A bare address copied without netmask inherits the source prefix. Returns the new `.id` and, for direct creation, its details.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      netmask: ipv4Netmask.optional(),

      address: z
        .string()
        .describe("IPv4 with a separate netmask, or CIDR such as '192.168.1.1/24'"),
      interface: z.string(),
      network: z
        .ipv4()
        .optional()
        .describe("Calculated IPv4 network, or the peer address for a /32 link."),
      broadcast: z
        .ipv4()
        .optional()
        .describe("Legacy field. CHR 7.25.3 accepts it but reports no broadcast value."),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      allow_overlap: z
        .boolean()
        .default(false)
        .describe(
          "Bypass the duplicate/overlap guard to add a secondary address in an existing subnet",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Adding IP address: address=${a.address}, interface=${a.interface}`);
      let cidr = effectiveCidr(a.address, a.netmask);
      if (!cidr)
        return "Error: Use a plain IPv4 address with netmask, or supply only a CIDR address.";
      if (a.copy_from && !cidr.includes("/")) {
        cidr = await copyAddressCidr("/ip address", a.copy_from, cidr, ctx);
        if (!cidr)
          return "Error: Could not read the source prefix. Supply a complete CIDR address.";
      }
      const error = ipv4NetworkError(cidr, a.network);
      if (error) return error;
      if (!a.allow_overlap) {
        const conflicts = await findAddressConflicts("/ip address", cidr, ctx);
        if (conflicts.length > 0) {
          return (
            `Refused: ${a.address} duplicates or overlaps ${conflicts.length} existing` +
            ` address(es): ${conflicts.join(", ")}. Choose a non-overlapping address, or` +
            ` re-run with allow_overlap=true to add it intentionally.`
          );
        }
      }
      const cmd = new Cmd("/ip address add")
        .set("address", a.netmask ? a.address : cidr)
        .set("interface", a.interface)
        .opt("netmask", a.netmask)
        .opt("network", a.network)
        .opt("broadcast", a.broadcast)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addInterfaceAddress(
        "/ip address",
        cmd,
        ctx,
        a,
        cidr.includes("/") ? cidr : `${cidr}/32`,
      );
    },
  }),

  defineTool({
    name: "list_ip_addresses",
    title: "List IPv4 Addresses",
    annotations: READ,
    description:
      "Lists IPv4 interface address assignments (`/ip address print`). Use this to enumerate" +
      " which addresses are bound to which interfaces, or to find `.id` values needed by" +
      " get_ip_address and remove_ip_address. Supports filtering by interface name" +
      " (interface_filter), address pattern (address_filter), network (network_filter)," +
      " disabled-only, or dynamic-only. For IPv6 use list_ipv6_addresses. Returns all matching" +
      " entries with address/prefix, interface, network, flags and IDs by default. Use actual_interface for the effective port or bridge, vrf for the routing instance and disabled, dynamic, invalid or slave for explicit flag comparisons.",
    inputSchema: {
      ...addressFilters,
      network_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing IP addresses");
      return printAddresses("/ip address", a, ctx);
    },
  }),

  defineTool({
    name: "get_ip_address",
    title: "Get IPv4 Address Details",
    annotations: READ,
    description:
      "Retrieves full detail for a single IPv4 address entry (`/ip address print detail`)." +
      " Accepts either a RouterOS `.id` (e.g. '*1', obtained from list_ip_addresses) or the" +
      " dotted-decimal CIDR address string (e.g. '192.168.1.1/24'). Use this to inspect one" +
      " specific assignment rather than the full list. For IPv6 use get_ipv6_address. Returns" +
      " the complete record including interface, network, flags, and `.id`.",
    inputSchema: {
      address_id: z.string().describe("RouterOS .id (e.g. '*1') or the address value"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting IP address details: address_id=${a.address_id}`);
      return getInterfaceAddress("/ip address", a.address_id, ctx);
    },
  }),

  defineTool({
    name: "update_ip_address",
    title: "Update IPv4 Address",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 address assignment (`/ip address set`) without deleting and " +
      "recreating it. Accepts either a RouterOS `.id` (e.g. '*1') or the current CIDR address " +
      "(e.g. '192.168.1.1/24'). Change address, interface, network, comment, or disabled state.",
    inputSchema: {
      broadcast: z
        .ipv4()
        .optional()
        .describe("Legacy field. CHR 7.25.3 accepts it but reports no broadcast value."),

      netmask: ipv4Netmask.optional(),

      address_id: z.string().describe("RouterOS .id (e.g. '*1') or current CIDR address"),
      address: z.string().optional().describe("New CIDR address, e.g. '192.168.1.2/24'"),
      interface: z.string().optional().describe("New interface name"),
      network: z
        .ipv4()
        .optional()
        .describe("Calculated IPv4 network, or the peer address for a /32 link."),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IP address: address_id=${a.address_id}`);
      const cidr = a.address === undefined ? undefined : effectiveCidr(a.address, a.netmask);
      if (a.address !== undefined && !cidr)
        return "Error: Use a plain IPv4 address with netmask, or supply only a CIDR address.";
      const networkError = ipv4NetworkError(cidr, a.network);
      if (networkError) return networkError;
      const id = await resolveAddressId("/ip address", a.address_id, ctx);
      if (!id) return "Error: Address not found or ambiguous. List addresses and use a stable .id.";
      if (a.interface !== undefined) {
        const error = await interfaceNameError(ctx, a.interface);
        if (error) return error;
      }
      const builder = new Cmd("/ip address set").set("numbers", id);
      const base = builder.build();
      const cmd = builder
        .opt("address", a.address)
        .opt("interface", a.interface)
        .opt("netmask", a.netmask)
        .opt("broadcast", a.broadcast)
        .opt("network", a.network)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IP address: ${result}`;
      const read = new Cmd("/ip address print detail show-ids where").set(".id", id);
      if (a.interface !== undefined) read.raw("and").raw(interfaceCondition(a.interface));
      if (cidr?.includes("/")) read.raw("and").raw(`address=${addressLiteral(cidr)}`);
      if (a.network !== undefined) read.raw("and").set("network", a.network);
      if (a.disabled !== undefined) read.raw("and").switch("disabled", a.disabled);
      const details = await executeMikrotikCommand(
        await printWithRowIds(read.build(), ctx),
        ctx,
      ).catch(() => "");
      if (
        readBackUnavailable(details) ||
        details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
      )
        return "Error: Address update unconfirmed. Read the row before retrying.";
      return `IP address updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ip_address",
    title: "Remove IPv4 Address",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPv4 interface address from the device (`/ip address remove`). Accepts" +
      " either a RouterOS `.id` (e.g. '*1', from list_ip_addresses) or the CIDR address value" +
      " (e.g. '192.168.1.1/24'); performs an existence check before deletion and returns a" +
      " not-found message if the entry is absent. For IPv6 use remove_ipv6_address. Returns" +
      " confirmation of successful removal.",
    inputSchema: { address_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IP address: address_id=${a.address_id}`);
      return removeInterfaceAddress("/ip address", a.address_id, ctx);
    },
  }),
];
