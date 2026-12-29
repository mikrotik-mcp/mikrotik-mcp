/** IPv4 DHCP Relay — `/ip dhcp-relay`. */
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { unsetProperties, dhcpRelayDelay } from "../core/schema";
import { prepareRename, replacementName } from "./_checked-write";

const dhcpServers = z
  .string()
  .regex(/^[^\p{Cc}]+$/u)
  .refine(
    (list) =>
      list.split(",").every((entry) => {
        const address = entry.trim();
        return (
          address !== "0.0.0.0" &&
          address !== "255.255.255.255" &&
          z.ipv4().safeParse(address).success
        );
      }),
    "Expected one or more valid upstream DHCP server IPv4 addresses.",
  )
  .describe(
    "Comma-separated upstream DHCP server IPv4 addresses. Use dhcp_server_vrf for the routing table.",
  );

export const ipDhcpRelayTools: ToolModule = [
  defineTool({
    name: "add_ip_dhcp_relay",
    title: "Add IPv4 DHCP Relay",
    annotations: WRITE,
    description:
      "Creates an IPv4 DHCP relay agent (`/ip dhcp-relay add`) that forwards DHCP requests " +
      "from a local interface to one or more upstream DHCP servers. For IPv6 use add_ipv6_dhcp_relay.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      dhcp_server_vrf: z.string().trim().min(1).optional(),
      local_address_as_src_ip: z.boolean().optional(),

      name: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Relay name. Omit for an automatically assigned name."),
      interface: z.string().describe("Interface facing DHCP clients"),
      dhcp_server: dhcpServers,
      local_address: z.ipv4().optional().describe("Local source IPv4 address for relayed packets"),
      delay_threshold: dhcpRelayDelay.optional(),
      add_relay_info: z.boolean().optional().describe("Insert DHCP Option 82 relay agent info"),
      relay_info_remote_id: z.string().optional(),
      disabled: z
        .boolean()
        .optional()
        .describe(
          "Pass false to enable explicitly. Omit for the RouterOS default (disabled on 7.25.3).",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Adding IPv4 DHCP relay: name=${a.name ?? "auto"}`);
      const cmd = new Cmd("/ip dhcp-relay add")
        .opt("name", a.name)
        .set("interface", a.interface)
        .set("dhcp-server", a.dhcp_server)
        .opt("local-address", a.local_address)
        .opt("dhcp-server-vrf", a.dhcp_server_vrf)
        .bool("local-address-as-src-ip", a.local_address_as_src_ip)
        .opt("delay-threshold", a.delay_threshold)
        .bool("add-relay-info", a.add_relay_info)
        .opt("relay-info-remote-id", a.relay_info_remote_id)
        .bool("disabled", a.disabled);
      if (a.copy_from || !a.name) return addVerifiedRow("/ip dhcp-relay", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add IPv4 DHCP relay: ${result}`;
      const details = await executeMikrotikCommand(
        `/ip dhcp-relay print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `IPv4 DHCP relay added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_ip_dhcp_relays",
    title: "List IPv4 DHCP Relays",
    annotations: READ,
    description: "Lists IPv4 DHCP relay agents (`/ip dhcp-relay print detail`).",
    inputSchema: {
      name_filter: z.string().optional(),
      interface_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPv4 DHCP relays");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      const result = await executeMikrotikCommand(
        `/ip dhcp-relay print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No IPv4 DHCP relays found." : `IPV4 DHCP RELAYS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ip_dhcp_relay",
    title: "Update IPv4 DHCP Relay",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 DHCP relay (`/ip dhcp-relay set`). Supports `unset`. Renaming verifies the original row ID and returns confirmation.",
    inputSchema: {
      dhcp_server_vrf: z.string().trim().min(1).optional(),
      local_address_as_src_ip: z.boolean().optional(),

      name: z.string(),
      new_name: replacementName,
      interface: z.string().optional(),
      dhcp_server: dhcpServers.optional(),
      local_address: z.ipv4().optional(),
      delay_threshold: dhcpRelayDelay.optional(),
      add_relay_info: z.boolean().optional(),
      relay_info_remote_id: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IPv4 DHCP relay: name=${a.name}`);
      const rename = await prepareRename("/ip dhcp-relay", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? `/ip dhcp-relay set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("interface", a.interface)
        .opt("dhcp-server", a.dhcp_server)
        .opt("local-address", a.local_address)
        .opt("dhcp-server-vrf", a.dhcp_server_vrf)
        .bool("local-address-as-src-ip", a.local_address_as_src_ip)
        .opt("delay-threshold", a.delay_threshold)
        .bool("add-relay-info", a.add_relay_info)
        .opt("relay-info-remote-id", a.relay_info_remote_id)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      if (rename) return rename.write(cmd);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IPv4 DHCP relay: ${result}`;
      const details = await executeMikrotikCommand(
        `/ip dhcp-relay print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `IPv4 DHCP relay '${a.name}' not found.`
        : `IPv4 DHCP relay updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ip_dhcp_relay",
    title: "Remove IPv4 DHCP Relay",
    annotations: DESTRUCTIVE,
    description: "Removes an IPv4 DHCP relay agent (`/ip dhcp-relay remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IPv4 DHCP relay: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/ip dhcp-relay print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `IPv4 DHCP relay '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/ip dhcp-relay remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IPv4 DHCP relay: ${result}`;
      return `IPv4 DHCP relay '${a.name}' removed successfully.`;
    },
  }),
];
