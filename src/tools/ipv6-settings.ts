/** Global IPv6 settings — `/ipv6 settings`. */
import { z } from "zod";
import { routerUint32 } from "../core/schema";
import { isRouterOS7172, neighborLimitError, routerOSVersion } from "../core/routeros-v6";
import { parseKeyValues } from "../core/routeros-parse";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";

const AcceptMode = z.enum(["yes", "no", "yes-if-forwarding-disabled"]);
const MultipathHashPolicy = z.enum(["l3", "l4", "l3-inner"]);

const recentFields = [
  "accept_router_advertisements_on",
  "disable_link_local_address",
  "allow_fast_path",
] as const;
const v7Fields = [
  "disable_ipv6",
  "min_neighbor_entries",
  "soft_max_neighbor_entries",
  "multipath_hash_policy",
  "stale_neighbor_timeout",
  "stale_neighbor_detect_interval",
] as const;

export const ipv6SettingsTools: ToolModule = [
  defineTool({
    name: "get_ipv6_settings",
    title: "Get IPv6 Global Settings",
    annotations: READ,
    description:
      "Read IPv6 global settings (`/ipv6 settings`) — the single device-wide control record " +
      "that governs whether IPv6 is enabled, packet forwarding, ICMP redirect acceptance, " +
      "router-advertisement acceptance, and the neighbor-cache limit.\n\n" +
      "Use this to inspect the current state before calling update_ipv6_settings. " +
      "This is not for per-interface IPv6 addresses (use add_ipv6_address / list_ipv6_addresses) " +
      "or routes (use list_ipv6_routes / add_ipv6_route) or firewall rules (use list_ipv6_filter_rules).\n\n" +
      "Returns the full `/ipv6 settings print` output as a text block.",
    async handler(_a, ctx) {
      ctx.info("Getting IPv6 settings");
      const result = await executeMikrotikCommand("/ipv6 settings print", ctx);
      return isEmpty(result) ? "Unable to read IPv6 settings." : `IPV6 SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ipv6_settings",
    title: "Update IPv6 Global Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update IPv6 global settings (`/ipv6 settings set`) — modify the device-wide IPv6 " +
      "control record that covers the enable/disable toggle, packet forwarding, ICMP redirect " +
      "acceptance, router-advertisement acceptance, and the neighbor-cache ceiling.\n\n" +
      "Use this to toggle IPv6 entirely or tune host-vs-router behavior. " +
      "This does NOT add IPv6 addresses (use add_ipv6_address), static routes " +
      "(use add_ipv6_route), or firewall rules (use create_ipv6_filter_rule / " +
      "create_ipv6_nat_rule / create_ipv6_mangle_rule). " +
      "To read the current state first, use get_ipv6_settings.\n\n" +
      "Argument notes:\n" +
      "    disable_ipv6: true turns off IPv6 device-wide.\n" +
      "    forward: true enables IPv6 packet forwarding (router mode).\n" +
      "    accept_redirects / accept_router_advertisements: 'yes', 'no', or\n" +
      "        'yes-if-forwarding-disabled' (the host-like default).\n" +
      "    max_neighbor_entries: integer cap on the IPv6 neighbor cache. RouterOS 6 supports only this threshold. On RouterOS 7, partial changes use the existing limits. Require min_neighbor_entries <= soft_max_neighbor_entries < max_neighbor_entries.\n\n" +
      "Returns the updated `/ipv6 settings print` output on success.",
    inputSchema: {
      disable_link_local_address: z.boolean().optional(),
      stale_neighbor_detect_interval: routerUint32.optional(),

      disable_ipv6: z.boolean().optional(),
      forward: z.boolean().optional(),
      accept_redirects: AcceptMode.optional(),
      accept_router_advertisements: AcceptMode.optional(),
      accept_router_advertisements_on: z
        .string()
        .optional()
        .describe("Interface list on which to accept router advertisements (e.g. 'all')."),
      max_neighbor_entries: routerUint32
        .min(128)
        .optional()
        .describe("Hard ceiling above the soft maximum. RouterOS 7.25+ accepts up to 2147483647."),
      min_neighbor_entries: routerUint32
        .max(4294967294)
        .optional()
        .describe(
          "Lower threshold for the IPv6 neighbor cache below which entries are not reclaimed.",
        ),
      soft_max_neighbor_entries: routerUint32
        .max(4294967294)
        .optional()
        .describe("Soft ceiling for the IPv6 neighbor cache before aggressive garbage collection."),
      stale_neighbor_timeout: z
        .union([
          routerUint32,
          z
            .string()
            .regex(/^\d+$/)
            .refine((value) => Number(value) <= 4294967295, "Use 0..4294967295."),
        ])
        .optional()
        .describe("Time before stale entries are purged, 0..4294967295 seconds (e.g. '60')."),
      multipath_hash_policy: MultipathHashPolicy.optional().describe(
        "Hashing fields for ECMP multipath route selection: l3, l4, or l3-inner.",
      ),
      allow_fast_path: z.boolean().optional().describe("Allow IPv6 FastPath processing."),
    },
    async handler(a, ctx) {
      const {
        min_neighbor_entries: min,
        soft_max_neighbor_entries: soft,
        max_neighbor_entries: max,
      } = a;
      if (
        (min !== undefined && soft !== undefined && min > soft) ||
        (max !== undefined && (soft ?? min ?? 0) >= max)
      )
        return "Error: Require min_neighbor_entries <= soft_max_neighbor_entries < max_neighbor_entries.";
      const limitError = await neighborLimitError(ctx, max ?? (soft ?? min ?? 0) + 1);
      if (limitError) return limitError;
      const recent = recentFields.find((key) => a[key] !== undefined);
      const v7 = v7Fields.find((key) => a[key] !== undefined);
      const version = recent || v7 || max !== undefined ? await routerOSVersion(ctx.device) : null;
      if (recent && isRouterOS7172(version)) return `Error: RouterOS 7.17.2 lacks ${recent}.`;
      const legacy = version?.major === 6;
      if (legacy && (recent || v7)) return `Error: RouterOS 6 lacks ${recent ?? v7}.`;

      const limits = {
        "min-neighbor-entries": min,
        "soft-max-neighbor-entries": soft,
        "max-neighbor-entries": max,
      };
      const count = Object.values(limits).filter((v) => v !== undefined).length;
      // Check the completed tuple, but send only the caller's patch.
      if (!legacy && count > 0 && count < 3) {
        const current = parseKeyValues(await executeMikrotikCommand("/ipv6 settings print", ctx));
        const [low, middle, high] = Object.entries(limits).map(
          ([field, value]) =>
            value ?? (/^\d+$/.test(current[field] ?? "") ? Number(current[field]) : Number.NaN),
        );
        if (![low, middle, high].every(Number.isSafeInteger))
          return "Error: Cannot verify current IPv6 neighbor limits. Read get_ipv6_settings or supply all three thresholds.";
        if (low > middle || middle >= high)
          return `Error: Require min_neighbor_entries <= soft_max_neighbor_entries < max_neighbor_entries. The requested and current limits give ${low}, ${middle}, ${high}.`;
      }
      ctx.info("Updating IPv6 settings");
      const cmd = new Cmd("/ipv6 settings set")
        .bool("disable-link-local-address", a.disable_link_local_address)
        .opt("stale-neighbor-detect-interval", a.stale_neighbor_detect_interval)
        .bool("disable-ipv6", a.disable_ipv6)
        .bool("forward", a.forward)
        .opt("accept-redirects", a.accept_redirects)
        .opt("accept-router-advertisements", a.accept_router_advertisements)
        .opt("accept-router-advertisements-on", a.accept_router_advertisements_on)
        .opt("max-neighbor-entries", a.max_neighbor_entries)
        .opt("min-neighbor-entries", a.min_neighbor_entries)
        .opt("soft-max-neighbor-entries", a.soft_max_neighbor_entries)
        .opt("stale-neighbor-timeout", a.stale_neighbor_timeout)
        .opt("multipath-hash-policy", a.multipath_hash_policy)
        .bool("allow-fast-path", a.allow_fast_path);

      const built = cmd.build();
      if (built === "/ipv6 settings set") return "No updates specified.";

      const result = await executeMikrotikCommand(built, ctx);
      if (looksLikeError(result)) return `Failed to update IPv6 settings: ${result}`;

      const details = await executeMikrotikCommand("/ipv6 settings print", ctx);
      if (count) {
        const saved = parseKeyValues(details);
        if (
          Object.entries(limits).some(
            ([field, value]) => value !== undefined && saved[field] !== String(value),
          )
        )
          return "Error: IPv6 neighbor limits unconfirmed. Read get_ipv6_settings before retrying.";
      }
      return `IPv6 settings updated successfully:\n\n${details}`;
    },
  }),
];
