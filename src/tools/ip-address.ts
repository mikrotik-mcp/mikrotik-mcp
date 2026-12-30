/** IP addresses — `/ip address`. */
import { unsetProperties } from "../core/schema";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { addressPrintInput, printInventory } from "./_terse";
import { addSelectors, addWithDetails, addVerifiedRow } from "./_create-rule";
import { resolveAddressId } from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd, quoted, readBackUnavailable } from "../core/routeros";
import { findAddressConflicts } from "../utils/ip-overlap";

const Netmask = z
  .ipv4()
  .refine(
    (mask) =>
      ipaddr.IPv4.isValid(mask) && ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask() !== null,
    "Expected a contiguous IPv4 netmask",
  );
function effectiveCidr(address: string, mask?: string) {
  if (!mask) return address;
  if (!z.ipv4().safeParse(address).success) return undefined;
  return `${address}/${ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask()}`;
}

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
      " Returns the new `.id` and, for direct creation, its details.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      netmask: Netmask.optional(),

      address: z
        .string()
        .describe("IPv4 with a separate netmask, or CIDR such as '192.168.1.1/24'"),
      interface: z.string(),
      network: z.string().optional(),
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
      const cidr = effectiveCidr(a.address, a.netmask);
      if (!cidr)
        return "Error: Use a plain IPv4 address with netmask, or supply only a CIDR address.";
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
        .set("address", a.address)
        .set("interface", a.interface)
        .opt("netmask", a.netmask)
        .opt("network", a.network)
        .opt("broadcast", a.broadcast)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/ip address", cmd, ctx, a);
      return addWithDetails("/ip address", cmd, "IP address", ctx);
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
      " entries with address/prefix, interface, network, flags and IDs by default.",
    inputSchema: {
      ...addressPrintInput,
      interface_filter: z.string().optional(),
      address_filter: z.string().optional(),
      network_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      dynamic_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing IP addresses");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.exact_address && a.address_filter)
        return "Error: Choose exact_address or address_filter.";
      if (a.exact_address) filters.push(`address=${quoted(a.exact_address)}`);
      if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);
      if (a.network_filter) filters.push(`network=${quoted(a.network_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.dynamic_only) filters.push("dynamic=yes");

      return printInventory("/ip address", filters, a, ctx);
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
      let result = await executeMikrotikCommand(
        `/ip address print detail show-ids where .id=${quoted(a.address_id)}`,
        ctx,
      );
      if (isEmpty(result)) {
        result = await executeMikrotikCommand(
          `/ip address print detail show-ids where address=${quoted(a.address_id)}`,
          ctx,
        );
      }
      return isEmpty(result)
        ? `IP address '${a.address_id}' not found.`
        : `IP ADDRESS DETAILS:\n\n${result}`;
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

      netmask: Netmask.optional(),

      address_id: z.string().describe("RouterOS .id (e.g. '*1') or current CIDR address"),
      address: z.string().optional().describe("New CIDR address, e.g. '192.168.1.2/24'"),
      interface: z.string().optional().describe("New interface name"),
      network: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IP address: address_id=${a.address_id}`);
      const cidr = a.address === undefined ? undefined : effectiveCidr(a.address, a.netmask);
      if (a.address !== undefined && !cidr)
        return "Error: Use a plain IPv4 address with netmask, or supply only a CIDR address.";
      const id = await resolveAddressId("/ip address", a.address_id, ctx);
      if (!id) return "Error: Address not found or ambiguous. List addresses and use a stable .id.";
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
      const details = await executeMikrotikCommand(read.build(), ctx);
      if (readBackUnavailable(details))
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
      const id = await resolveAddressId("/ip address", a.address_id, ctx);
      if (!id) return "Error: Address not found or ambiguous. List addresses and use a stable .id.";
      const result = await executeMikrotikCommand(
        new Cmd("/ip address remove").set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IP address: ${result}`;
      return `IP address '${a.address_id}' removed successfully.`;
    },
  }),
];
