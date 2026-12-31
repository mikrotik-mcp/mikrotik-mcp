/** IPv4 DHCP client — `/ip dhcp-client` (get an address/gateway/DNS on an interface). */
import { isRouterOS725OrLater } from "../core/routeros-v6";
import { addDhcpService, changeDhcpService, getDhcpService } from "./_dhcp-service";
import { z } from "zod";
import { printDhcpService, dhcpClientInput } from "./_terse";
import { addSelectors } from "./_create-rule";
import { rowId } from "./_row-operation";
import { prepareEventChange, replacementInterface } from "./_checked-write";
import { dhcpClientStatus, routeDistance } from "../core/schema";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { yesno, Cmd } from "../core/routeros";

const menu = "/ip dhcp-client";
const DefaultRoute = z.union([z.boolean(), z.enum(["yes", "no", "special-classless"])]);

export const ipDhcpClientTools: ToolModule = [
  defineTool({
    name: "list_dhcp_clients",
    title: "List DHCP Clients",
    annotations: READ,
    description:
      "Lists IPv4 DHCP clients (`/ip dhcp-client print`) — each interface configured to obtain its " +
      "address/gateway/DNS from an upstream DHCP server (typically a WAN port). Shows the bound address, " +
      "status, and whether a default route / peer DNS is used. Optional `interface_filter`. For one " +
      "client's detail use get_dhcp_client; to add one use add_dhcp_client. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.",
    inputSchema: {
      ...dhcpClientInput,
      interface_filter: z
        .string()
        .optional()
        .describe("RouterOS interface pattern. Omit exact_interface."),
      exact_interface: z
        .string()
        .min(1)
        .optional()
        .describe("Complete interface name. Omit interface_filter."),
      exact_name: z.string().min(1).optional(),
      status_filter: dhcpClientStatus.optional(),
    },
    async handler(a, ctx) {
      return printDhcpService("/ip dhcp-client", a, ctx);
    },
  }),

  defineTool({
    name: "get_dhcp_client",
    title: "Get DHCP Client Detail",
    annotations: READ,
    description:
      "Returns public DHCP client details for an exact interface name, including status, address, gateway and lease time. Omits scripts and reconfiguration keys. Use list_dhcp_clients to find the complete name.",
    inputSchema: { interface: z.string().describe("Interface name, e.g. 'ether1'") },
    async handler(a, ctx) {
      ctx.info(`Getting DHCP client: ${a.interface}`);
      return getDhcpService(menu, ctx, a.interface);
    },
  }),

  defineTool({
    name: "add_dhcp_client",
    title: "Add DHCP Client",
    annotations: WRITE,
    description:
      "Adds an IPv4 DHCP client on an interface (`/ip dhcp-client add`) so it obtains an address from " +
      "an upstream DHCP server — the usual way to configure a WAN port. `add_default_route` installs " +
      "the received gateway; `use_peer_dns`/`use_peer_ntp` adopt the server's DNS/NTP. Returns the " +
      "created client's detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().trim().min(1).optional(),

      default_route_tables: z.string().trim().min(1).optional(),
      check_gateway: z.enum(["none", "arp", "ping", "bfd"]).optional(),
      use_broadcast: z.enum(["always", "never", "both"]).optional(),
      vlan_priority: z.number().int().min(0).max(7).optional(),
      dscp: z.number().int().min(0).max(63).optional(),
      allow_reconfigure: z.boolean().optional(),

      interface: z.string().describe("Interface to run the DHCP client on, e.g. 'ether1'"),
      add_default_route: DefaultRoute.optional().describe("Install the received default gateway"),
      default_route_distance: routeDistance()
        .optional()
        .describe("Administrative distance of the installed default route"),
      use_peer_dns: z.boolean().optional(),
      use_peer_ntp: z.boolean().optional(),
      dhcp_options: z
        .string()
        .optional()
        .describe("Comma-separated DHCP options to send, e.g. 'hostname,clientid'"),
      client_id: z
        .string()
        .optional()
        .describe("Override the DHCP client identifier sent to the server"),
      host_name: z.string().optional().describe("Host name sent to the DHCP server"),
      script: z.string().optional().describe("Script run on lease bound/released"),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (
        (a.host_name !== undefined || a.client_id !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Use dhcp_options with configured DHCP options 12 and 61 instead of host_name or client_id.";
      if (a.copy_from && !a.name) return "Error: Supply a new name for the DHCP client copy.";
      ctx.info(`Adding DHCP client on ${a.interface}`);
      const cmd = new Cmd("/ip dhcp-client add")
        .set("interface", a.interface)
        .opt("name", a.name)
        .opt(
          "add-default-route",
          typeof a.add_default_route === "boolean"
            ? yesno(a.add_default_route)
            : a.add_default_route,
        )
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns)
        .bool("use-peer-ntp", a.use_peer_ntp)
        .opt("dhcp-options", a.dhcp_options)
        .opt("client-id", a.client_id)
        .opt("host-name", a.host_name)
        .opt("script", a.script)
        .opt("default-route-tables", a.default_route_tables)
        .opt("check-gateway", a.check_gateway)
        .opt("use-broadcast", a.use_broadcast)
        .opt("vlan-priority", a.vlan_priority)
        .opt("dscp", a.dscp)
        .bool("allow-reconfigure", a.allow_reconfigure)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addDhcpService(menu, ctx, cmd, a, a.script);
    },
  }),

  defineTool({
    name: "set_dhcp_client",
    title: "Update DHCP Client",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates one DHCP client by exact interface name (`/ip dhcp-client set numbers=...`) — toggle " +
      "`add_default_route`, `use_peer_dns`, `use_peer_ntp`, or `disabled`. No-ops if nothing is " +
      "supplied. Use new_interface to move a static client and verify its stable ID. Use an empty string to clear script. Script changes verify the selected ID and script without returning its text.",
    inputSchema: {
      new_interface: replacementInterface,
      name: z.string().trim().min(1).optional(),

      default_route_tables: z.string().trim().min(1).optional(),
      check_gateway: z.enum(["none", "arp", "ping", "bfd"]).optional(),
      use_broadcast: z.enum(["always", "never", "both"]).optional(),
      vlan_priority: z.number().int().min(0).max(7).optional(),
      dscp: z.number().int().min(0).max(63).optional(),
      allow_reconfigure: z.boolean().optional(),

      interface: z.string(),
      add_default_route: DefaultRoute.optional(),
      default_route_distance: routeDistance()
        .optional()
        .describe("Administrative distance of the installed default route"),
      use_peer_dns: z.boolean().optional(),
      use_peer_ntp: z.boolean().optional(),
      dhcp_options: z
        .string()
        .optional()
        .describe("Comma-separated DHCP options to send, e.g. 'hostname,clientid'"),
      client_id: z
        .string()
        .optional()
        .describe("Override the DHCP client identifier sent to the server"),
      host_name: z.string().optional().describe("Host name sent to the DHCP server"),
      script: z.string().optional().describe("Script run on lease bound/released"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (
        (a.host_name !== undefined || a.client_id !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Use dhcp_options with configured DHCP options 12 and 61 instead of host_name or client_id.";
      ctx.info(`Updating DHCP client on ${a.interface}`);
      const row = await prepareEventChange(ctx, menu, a.interface, a.new_interface ?? a.interface, {
        script: a.script,
      });
      if (!row || typeof row === "string") return row ?? "Error: Missing DHCP client selector.";
      const cmd = new Cmd(row.base)
        .opt("interface", a.new_interface)
        .opt("name", a.name)
        .opt(
          "add-default-route",
          typeof a.add_default_route === "boolean"
            ? yesno(a.add_default_route)
            : a.add_default_route,
        )
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns)
        .bool("use-peer-ntp", a.use_peer_ntp)
        .opt("dhcp-options", a.dhcp_options)
        .opt("client-id", a.client_id)
        .opt("host-name", a.host_name)
        .opt("default-route-tables", a.default_route_tables)
        .opt("check-gateway", a.check_gateway)
        .opt("use-broadcast", a.use_broadcast)
        .opt("vlan-priority", a.vlan_priority)
        .opt("dscp", a.dscp)
        .bool("allow-reconfigure", a.allow_reconfigure)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .build();
      if (cmd === row.base && a.script === undefined) return "No updates specified.";
      return row.write(cmd);
    },
  }),

  defineTool({
    name: "renew_dhcp_client",
    title: "Renew / Release DHCP Lease",
    annotations: WRITE,
    description:
      "Request a DHCP lease renewal using either an exact interface name or the stable client ID from list_dhcp_clients. " +
      "With release=true the client gives up the address and starts requesting a new lease. This can interrupt connectivity. Returns the current status when available.",
    inputSchema: {
      interface: z.string().min(1).optional(),
      numbers: rowId.optional(),
      release: z.boolean().default(false).describe("true = release the lease; false = renew"),
    },
    async handler(a, ctx) {
      const action = a.release ? "release" : "renew";
      return changeDhcpService(menu, ctx, a.interface, action, a.numbers);
    },
  }),

  defineTool({
    name: "remove_dhcp_client",
    title: "Remove DHCP Client",
    annotations: DESTRUCTIVE,
    description:
      "Removes one DHCP client by exact interface name (`/ip dhcp-client remove numbers=...`) — the " +
      "interface stops obtaining an address from DHCP (set a static address separately if needed). " +
      "Confirms removal or reports not-found.",
    inputSchema: { interface: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing DHCP client on ${a.interface}`);
      return changeDhcpService(menu, ctx, a.interface, "remove");
    },
  }),
];
