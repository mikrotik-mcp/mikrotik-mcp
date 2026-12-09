/** Global IPv4 settings — `/ip settings`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";

const RpFilter = z.enum(["no", "loose", "strict"]);
const TcpTimestamps = z.enum(["random-offset", "raw-ts", "disabled"]);
const MultipathHashPolicy = z.enum(["l3", "l4", "l3-inner"]);

export const ipSettingsTools: ToolModule = [
  defineTool({
    name: "get_ip_settings",
    title: "Get IPv4 Global Settings",
    annotations: READ,
    description:
      "Read IPv4 global settings (`/ip settings print`) — IP forwarding, FastPath and FastTrack " +
      "active status and packet/byte counters, RP filter, TCP syncookies/timestamps, redirect " +
      "acceptance, ECMP multipath hash policy, and ARP/neighbor cache ceilings.\n\n" +
      "Use this to check whether FastPath or FastTrack is active or to inspect kernel IPv4 tuning " +
      "before calling update_ip_settings. For IPv6 global settings use get_ipv6_settings.\n\n" +
      "Returns the full `/ip settings print` output as a text block.",
    async handler(_a, ctx) {
      ctx.info("Getting IPv4 settings");
      const result = await executeMikrotikCommand("/ip settings print", ctx);
      return isEmpty(result) ? "Unable to read IPv4 settings." : `IP SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ip_settings",
    title: "Update IPv4 Global Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update IPv4 global settings (`/ip settings set`) — modify device-wide IPv4 kernel controls " +
      "such as FastPath (`allow_fast_path`), `rp_filter`, `tcp_syncookies`, `tcp_timestamps`, " +
      "`ip_forward`, ICMP redirect acceptance, ECMP hash policy, and neighbor table limits.\n\n" +
      "Read the current values first with get_ip_settings. For IPv6 global settings use " +
      "update_ipv6_settings.\n\n" +
      "Returns the updated `/ip settings print` output on success.",
    inputSchema: {
      ip_forward: z.boolean().optional().describe("Enable IPv4 packet forwarding (router mode)."),
      send_redirects: z.boolean().optional().describe("Allow sending ICMP redirect messages."),
      accept_source_route: z
        .boolean()
        .optional()
        .describe("Accept IPv4 packets with source-routing options."),
      accept_redirects: z.boolean().optional().describe("Accept ICMP redirect messages."),
      secure_redirects: z
        .boolean()
        .optional()
        .describe("Accept ICMP redirects only from gateways in the default gateway list."),
      rp_filter: RpFilter.optional().describe("Reverse-path filtering mode: no, loose, or strict."),
      ipv4_multipath_hash_policy: MultipathHashPolicy.optional().describe(
        "ECMP multipath hash policy: l3, l4, or l3-inner.",
      ),
      tcp_syncookies: z
        .boolean()
        .optional()
        .describe("Enable TCP SYN cookies to mitigate SYN flood attacks."),
      tcp_timestamps: TcpTimestamps.optional().describe(
        "TCP timestamps mode: random-offset, raw-ts, or disabled.",
      ),
      max_neighbor_entries: z
        .number()
        .int()
        .optional()
        .describe("Hard ceiling on the IPv4 ARP/neighbor table."),
      arp_timeout: z.string().optional().describe("ARP entry timeout, e.g. '30s' or '1m'."),
      icmp_rate_limit: z.number().int().optional().describe("ICMP error rate limit."),
      icmp_rate_mask: z
        .string()
        .optional()
        .describe("Bitmask of ICMP types subject to rate limit."),
      route_cache: z.boolean().optional().describe("Enable route cache (RouterOS v6 / legacy)."),
      allow_fast_path: z.boolean().optional().describe("Allow IPv4 FastPath processing."),
      loose_tcp_tracking: z
        .boolean()
        .optional()
        .describe("Use loose TCP connection tracking state checks."),
    },
    async handler(a, ctx) {
      ctx.info("Updating IPv4 settings");
      const cmd = new Cmd("/ip settings set")
        .bool("ip-forward", a.ip_forward)
        .bool("send-redirects", a.send_redirects)
        .bool("accept-source-route", a.accept_source_route)
        .bool("accept-redirects", a.accept_redirects)
        .bool("secure-redirects", a.secure_redirects)
        .opt("rp-filter", a.rp_filter)
        .opt("ipv4-multipath-hash-policy", a.ipv4_multipath_hash_policy)
        .bool("tcp-syncookies", a.tcp_syncookies)
        .opt("tcp-timestamps", a.tcp_timestamps)
        .opt("max-neighbor-entries", a.max_neighbor_entries)
        .opt("arp-timeout", a.arp_timeout)
        .opt("icmp-rate-limit", a.icmp_rate_limit)
        .opt("icmp-rate-mask", a.icmp_rate_mask)
        .bool("route-cache", a.route_cache)
        .bool("allow-fast-path", a.allow_fast_path)
        .bool("loose-tcp-tracking", a.loose_tcp_tracking)
        .build();

      if (cmd === "/ip settings set") return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IPv4 settings: ${result}`;

      const details = await executeMikrotikCommand("/ip settings print", ctx);
      return `IPv4 settings updated successfully:\n\n${details}`;
    },
  }),
  // ── IPv4 Connection Tracking — `/ip firewall connection tracking` ─────────
  defineTool({
    name: "get_connection_tracking_settings",
    title: "Get Firewall Connection Tracking Settings",
    annotations: READ,
    description:
      "Read IPv4 firewall connection-tracking configuration and live counters " +
      "(`/ip firewall connection tracking print`) — enabled state, `loose-tcp-tracking`, " +
      "`max-entries`, `total-entries`, TCP/UDP/ICMP timeouts, and FastPath/FastTrack compatibility. " +
      "Use before modifying connection-tracking parameters or diagnosing conntrack table pressure.",
    async handler(_a, ctx) {
      ctx.info("Getting connection tracking settings");
      const result = await executeMikrotikCommand("/ip firewall connection tracking print", ctx);
      return isEmpty(result)
        ? "Unable to read connection tracking settings."
        : `CONNECTION TRACKING SETTINGS:\n\n${result}`;
    },
  }),
];
