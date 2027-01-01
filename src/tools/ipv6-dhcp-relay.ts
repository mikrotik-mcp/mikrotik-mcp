/** DHCPv6 relay — `/ipv6 dhcp-relay`. */
import { dhcpOptionHint } from "./_dhcp-options";
import { addDhcpService, changeDhcpService, getDhcpService } from "./_dhcp-service";
import { z } from "zod";
import { printDhcpService, dhcpRelayInput } from "./_terse";
import { dhcpRelayDelay, dhcpv6Servers } from "../core/schema";
import { addSelectors } from "./_create-rule";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd } from "../core/routeros";

export const ipv6DhcpRelayTools: ToolModule = [
  defineTool({
    name: "add_ipv6_dhcp_relay",
    title: "Add IPv6 DHCP Relay",
    annotations: WRITE,
    description:
      "Creates an IPv6 DHCP relay agent (`/ipv6 dhcp-relay`) that forwards DHCPv6 client " +
      "requests from a local interface to one or more upstream DHCPv6 servers. Use when clients " +
      "on a subnet cannot reach the DHCPv6 server directly and need relay forwarding. " +
      "For serving DHCPv6 addresses directly (no relay) use create_ipv6_dhcp_server. " +
      "Returns public details with the new relay ID or a verified copy receipt.\n\n" +
      "Args:\n" +
      "    dhcp_server: comma-separated IPv6 address(es) of upstream DHCPv6 servers.\n" +
      "    interface: the interface facing the DHCPv6 clients.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      dhcp_options: z
        .string()
        .optional()
        .describe(`Comma-separated relay options. ${dhcpOptionHint}`),
      store_relayed_bindings: z.boolean().optional(),
      link_address: z.ipv6().optional(),

      name: z.string().trim().min(1),
      interface: z.string().describe("Interface facing the DHCPv6 clients"),
      dhcp_server: dhcpv6Servers,
      delay_threshold: dhcpRelayDelay.optional(),
      delay_time: dhcpRelayDelay
        .optional()
        .describe("Alias for delay_threshold, in whole seconds or none."),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.delay_threshold && a.delay_time) return "Error: Supply only one delay threshold.";
      ctx.info(`Adding DHCPv6 relay: name=${a.name}`);
      const cmd = new Cmd("/ipv6 dhcp-relay add")
        .set("name", a.name)
        .set("interface", a.interface)
        .set("dhcp-server", a.dhcp_server)
        .bool("store-relayed-bindings", a.store_relayed_bindings)
        .opt("link-address", a.link_address)
        .opt("delay-threshold", a.delay_threshold ?? a.delay_time)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addDhcpService("/ipv6 dhcp-relay", ctx, cmd, a);
    },
  }),

  defineTool({
    name: "list_ipv6_dhcp_relays",
    title: "List IPv6 DHCP Relays",
    annotations: READ,
    description:
      "Lists IPv6 DHCP relay agents (`/ipv6 dhcp-relay`) configured on the device. " +
      "Use to enumerate all DHCPv6 relay forwarders or to find a relay's `name` for use with " +
      "get_ipv6_dhcp_relay, enable_ipv6_dhcp_relay, disable_ipv6_dhcp_relay, or " +
      "remove_ipv6_dhcp_relay. Supports optional filtering by name substring, interface, or " +
      "disabled state. Returns all matching relay entries. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: { ...dhcpRelayInput, disabled_only: z.boolean().default(false) },
    async handler(a, ctx) {
      return printDhcpService("/ipv6 dhcp-relay", a, ctx);
    },
  }),

  defineTool({
    name: "get_ipv6_dhcp_relay",
    title: "Get IPv6 DHCP Relay Details",
    annotations: READ,
    description:
      "Retrieves full detail for a single IPv6 DHCP relay agent (`/ipv6 dhcp-relay print detail`) " +
      "by name. Use to inspect a specific relay's configuration including its upstream servers and " +
      "client-facing interface. For a summary listing of all relays use list_ipv6_dhcp_relays. " +
      "Returns public fields for the named relay, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting DHCPv6 relay details: name=${a.name}`);
      return getDhcpService("/ipv6 dhcp-relay", ctx, a.name);
    },
  }),

  defineTool({
    name: "enable_ipv6_dhcp_relay",
    title: "Enable IPv6 DHCP Relay",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled IPv6 DHCP relay agent (`/ipv6 dhcp-relay enable`) by name. " +
      "Use to re-activate relay forwarding that was previously stopped without deleting the entry. " +
      "For the inverse operation use disable_ipv6_dhcp_relay; to create a new relay use " +
      "add_ipv6_dhcp_relay. The `name` must match an entry returned by list_ipv6_dhcp_relays.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling DHCPv6 relay: name=${a.name}`);
      return changeDhcpService("/ipv6 dhcp-relay", ctx, a.name, "enable");
    },
  }),

  defineTool({
    name: "disable_ipv6_dhcp_relay",
    title: "Disable IPv6 DHCP Relay",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables an active IPv6 DHCP relay agent (`/ipv6 dhcp-relay disable`) by name without " +
      "removing it. Use to temporarily stop DHCPv6 request forwarding on a relay. " +
      "For the inverse operation use enable_ipv6_dhcp_relay; to permanently delete the relay use " +
      "remove_ipv6_dhcp_relay. The `name` must match an entry returned by list_ipv6_dhcp_relays.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling DHCPv6 relay: name=${a.name}`);
      return changeDhcpService("/ipv6 dhcp-relay", ctx, a.name, "disable");
    },
  }),

  defineTool({
    name: "remove_ipv6_dhcp_relay",
    title: "Remove IPv6 DHCP Relay",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv6 DHCP relay agent (`/ipv6 dhcp-relay remove`) by name. " +
      "Resolves one stable ID and verifies its removal. " +
      "Use to permanently tear down relay forwarding for a subnet; to disable temporarily " +
      "without deleting use disable_ipv6_dhcp_relay. " +
      "The `name` must match an entry returned by list_ipv6_dhcp_relays.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing DHCPv6 relay: name=${a.name}`);
      return changeDhcpService("/ipv6 dhcp-relay", ctx, a.name, "remove");
    },
  }),
];
