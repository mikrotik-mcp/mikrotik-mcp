/** IPv4 DHCP Relay — `/ip dhcp-relay`. */
import { dhcpInputError, addDhcpService, changeDhcpService, dhcpDetails } from "./_dhcp-service";
import { z } from "zod";
import { printDhcpService, dhcpRelayInput } from "./_terse";
import { addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, readBackUnavailable, looksLikeError } from "../core/routeros";
import { unsetProperties, dhcpRelayDelay } from "../core/schema";
import { resolveSingleRowId, interfaceCondition, interfaceNameError } from "./_row-operation";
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
      return addDhcpService("/ip dhcp-relay", ctx, cmd, a);
    },
  }),

  defineTool({
    name: "list_ip_dhcp_relays",
    title: "List IPv4 DHCP Relays",
    annotations: READ,
    description:
      "Lists IPv4 DHCP relay agents (`/ip dhcp-relay print detail`). Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: dhcpRelayInput,
    async handler(a, ctx) {
      return printDhcpService("/ip dhcp-relay", a, ctx);
    },
  }),

  defineTool({
    name: "update_ip_dhcp_relay",
    title: "Update IPv4 DHCP Relay",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates one IPv4 DHCP relay by name and stable ID. Use a complete interface name. Supports `unset` and verifies renames.",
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
      const unsupported = await dhcpInputError("/ip dhcp-relay", ctx, a);
      if (unsupported) return unsupported;
      ctx.info(`Updating IPv4 DHCP relay: name=${a.name}`);
      if (a.interface !== undefined) {
        const error = await interfaceNameError(ctx, a.interface);
        if (error) return error;
      }
      const rename = await prepareRename("/ip dhcp-relay", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? "/ip dhcp-relay set";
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
      if (rename) {
        const target = a.interface;
        if (target === undefined) return rename.write(cmd);
        return rename.write(
          cmd,
          async (id) => {
            const check = new Cmd("/ip dhcp-relay print count-only where")
              .set(".id", id)
              .raw("and")
              .raw(interfaceCondition(target));
            return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1";
          },
          "Relay name and interface",
        );
      }
      const id = await resolveSingleRowId("/ip dhcp-relay", "name", a.name, undefined, ctx);
      if (!id) return "Error: IPv4 DHCP relay not found or selector ambiguous.";
      const result = await executeMikrotikCommand(new Cmd(cmd).set("numbers", id).build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the relay update.";
      const details = await dhcpDetails("/ip dhcp-relay", ctx, {
        id,
        name: a.name,
        interface: a.interface,
      }).catch(() => undefined);
      return !details || readBackUnavailable(details)
        ? "Error: Relay update unconfirmed. Verify state before retrying."
        : `IPv4 DHCP relay updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ip_dhcp_relay",
    title: "Remove IPv4 DHCP Relay",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPv4 DHCP relay agent by name and verifies the stable row ID was removed.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IPv4 DHCP relay: name=${a.name}`);
      return changeDhcpService("/ip dhcp-relay", ctx, a.name, "remove");
    },
  }),
];
