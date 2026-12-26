/** Routing settings — `/routing settings` (RouterOS v7). */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, commandUnsupported, Cmd } from "../core/routeros";

const UNSUPPORTED =
  "Routing settings are not available on this device (requires RouterOS v7 with the routing package).";

const HASH_POLICY = ["l3", "l3-inner", "l4"] as const;

export const routingSettingsTools: ToolModule = [
  defineTool({
    name: "get_routing_settings",
    title: "Get Global Routing Settings",
    annotations: READ,
    description:
      "Reads global routing daemon settings (`/routing settings print`) on RouterOS v7 — " +
      "use get_ip_settings and get_ipv6_settings for the respective multipath policies. " +
      "For individual IPv4 route entries use list_routes; for IPv6 routes use list_ipv6_routes; " +
      "for policy-routing rules use list_routing_rules; for BGP peers use list_bgp_connections. " +
      "Returns all fields from /routing settings.",
    async handler(_a, ctx) {
      ctx.info("Getting routing settings");
      const result = await executeMikrotikCommand("/routing settings print", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No routing settings reported." : `ROUTING SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_routing_settings",
    title: "Update Global Routing Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Sets global routing settings on RouterOS v7 using the relevant IP and routing menus — " +
      "controls ECMP/multipath hash policy and VRF-as-interface behavior. " +
      "`ipv4_multipath_hash_policy` and `ipv6_multipath_hash_policy` choose how equal-cost next-hops are selected: " +
      "`l3` = src/dst IP only, `l3-inner` = inner packet header for tunnelled traffic, `l4` = include L4 src/dst ports. " +
      "`ipv4_vrf_as_interface` exposes VRFs as interfaces to the rest of the config. " +
      "For modifying individual IPv4 route entries use update_route; " +
      "for policy-based routing rules use update_routing_rule. " +
      "Verifies each requested value. Changes across menus are sequential and may partially apply.",
    inputSchema: {
      ipv4_multipath_hash_policy: z.enum(HASH_POLICY).optional(),
      ipv6_multipath_hash_policy: z.enum(HASH_POLICY).optional(),
      ipv4_vrf_as_interface: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating routing settings");
      const changes = [
        ["/ip settings", "ipv4-multipath-hash-policy", a.ipv4_multipath_hash_policy],
        ["/ipv6 settings", "multipath-hash-policy", a.ipv6_multipath_hash_policy],
        [
          "/routing settings",
          "ipv4-vrf-as-interface",
          a.ipv4_vrf_as_interface === undefined
            ? undefined
            : a.ipv4_vrf_as_interface
              ? "yes"
              : "no",
        ],
      ] as const;
      const pending = changes.filter(([, , value]) => value !== undefined);
      if (!pending.length) return "No updates specified.";
      // Preflight every menu before changing any family.
      for (const [menu, key] of pending) {
        const current = await executeMikrotikCommand(new Cmd(menu).raw("print").build(), ctx);
        if (looksLikeError(current) && !commandUnsupported(current))
          return `Failed to update routing settings: ${current}`;
        if (!new RegExp(`^\\s*${key}:`, "m").test(current))
          return `Error: ${key} is not available on this device. No changes applied.`;
      }
      const verified: string[] = [];
      for (const [menu, key, value] of pending) {
        const result = await executeMikrotikCommand(
          new Cmd(menu).raw("set").set(key, value!).build(),
          ctx,
        );
        if (looksLikeError(result))
          return `Failed to update routing settings: ${result}. Check for partial changes.`;
        const details = await executeMikrotikCommand(new Cmd(menu).raw("print").build(), ctx);
        if (!new RegExp(`^\\s*${key}:\\s*${value}\\s*$`, "m").test(details))
          return `Error: Cannot verify ${key}. Check for partial changes.`;
        verified.push(`${menu} ${key}: ${value}`);
      }
      return `Routing settings updated:\n\n${verified.join("\n")}`;
    },
  }),
];
