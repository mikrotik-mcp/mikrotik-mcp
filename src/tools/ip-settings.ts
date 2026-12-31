/** Global IPv4 settings — `/ip settings`. */
import { projectedRows } from "./_projected-rows";
import { isRouterOS7172, neighborLimitError, routerOSVersion } from "../core/routeros-v6";
import { parseKeyValues } from "../core/routeros-parse";
import { portNumber, routerUint32 } from "../core/schema";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const RpFilter = z.enum(["no", "loose", "strict"]);
const TcpTimestamps = z.enum(["random-offset", "enabled", "disabled"]);
const MultipathHashPolicy = z.enum(["l3", "l4", "l3-inner"]);

const recentFields = ["ipv4_fragment_time", "ipv4_high_fragment_thresh"] as const;
const v7Fields = [
  "ipv4_multipath_hash_policy",
  "tcp_timestamps",
  "icmp_errors_use_inbound_interface_address",
] as const;

const connectionFilters = {
  protocol_filter: z.string().optional().describe("Exact protocol, e.g. 'tcp', 'udp', 'icmp'"),
  src_address_filter: z.string().optional().describe("Partial src-address match"),
  dst_address_filter: z.string().optional().describe("Partial dst-address match"),
  src_port_filter: z.number().int().min(1).max(65535).optional().describe("Exact source port"),
  dst_port_filter: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .optional()
    .describe("Exact destination port, e.g. 1194 or 443"),
  connection_mark_filter: z.string().optional().describe("Exact connection-mark match"),
  fasttrack_only: z.boolean().default(false).describe("Show only fasttracked connections"),
  count_only: z.boolean().default(false).describe("Return only the matching connection count"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(50)
    .describe("Max lines to return (ignored if count_only)"),
  show_ids: z.boolean().default(false).describe("Show stable .id values for connection management"),
  detail: z.boolean().default(false).describe("Include all connection fields"),
  tcp_state: z.string().trim().min(1).optional().describe("Exact TCP state such as established"),
  reply_src_address_filter: z.string().optional().describe("Reply source address pattern"),
  reply_dst_address_filter: z.string().optional().describe("Reply destination address pattern"),
  seen_reply: z.boolean().optional(),
  assured: z.boolean().optional(),
};
type ConnectionQuery = z.infer<z.ZodObject<typeof connectionFilters>>;
async function readConnections(ip: "/ip" | "/ipv6", a: ConnectionQuery, ctx: ToolContext) {
  const filters: string[] = [];
  if (a.protocol_filter) filters.push(`protocol=${quoted(a.protocol_filter)}`);
  if (a.src_address_filter) filters.push(`src-address~${quoted(a.src_address_filter)}`);
  if (a.dst_address_filter) filters.push(`dst-address~${quoted(a.dst_address_filter)}`);
  if (a.src_port_filter !== undefined) filters.push(`src-port=${a.src_port_filter}`);
  if (a.dst_port_filter !== undefined) filters.push(`dst-port=${a.dst_port_filter}`);
  if (a.connection_mark_filter) filters.push(`connection-mark=${quoted(a.connection_mark_filter)}`);
  if (a.fasttrack_only) filters.push("fasttrack=yes");

  if (a.tcp_state) filters.push(`tcp-state=${quoted(a.tcp_state)}`);
  if (a.reply_src_address_filter)
    filters.push(`reply-src-address~${quoted(a.reply_src_address_filter)}`);
  if (a.reply_dst_address_filter)
    filters.push(`reply-dst-address~${quoted(a.reply_dst_address_filter)}`);
  if (a.seen_reply !== undefined) filters.push(a.seen_reply ? "seen-reply=yes" : "seen-reply=no");
  if (a.assured !== undefined) filters.push(a.assured ? "assured=yes" : "assured=no");
  const cmd = new Cmd(`${ip} firewall connection print`);
  if (a.count_only) cmd.raw("count-only");
  else cmd.raw(a.detail ? "detail" : "terse").raw(a.show_ids ? "show-ids" : undefined);
  const raw = await executeMikrotikCommand(
    cmd.raw(filters.length ? `where ${filters.join(" ")}` : undefined).build(),
    ctx,
  );
  if (looksLikeError(raw)) return "Error: Failed to read firewall connections.";
  if (a.count_only) {
    if (!/^\d+$/.test(raw.trim())) return "Error: Invalid connection count.";
    return `FIREWALL CONNECTIONS COUNT: ${raw.trim()}`;
  }
  if (isEmpty(raw)) return "No active firewall connections matching the criteria.";
  const lines = raw
    .replace(/\r/g, "")
    .split(a.detail ? /\n(?=\s*\d+\s)/ : "\n")
    .filter((l) => l.trim() !== "");
  const suffix =
    lines.length > a.limit
      ? `\n\n(showing ${a.limit} of ${lines.length} matching connections)`
      : "";
  return `ACTIVE FIREWALL CONNECTIONS:\n\n${lines.slice(0, a.limit).join("\n")}${suffix}`;
}
export const ipSettingsTools: ToolModule = [
  defineTool({
    name: "sample_connection_counters",
    title: "Sample IPv4 or IPv6 flow counters by connection mark",
    annotations: READ,
    description:
      "Compare two bounded snapshots for one client, destination, protocol and destination port. Group original/reply byte and packet deltas by connection mark (a link label only if configured that way). No WAN is inferred for unmarked flows. Look up only the client's ARP or IPv6 neighbor interface. No payloads, MACs or other clients. Requires split address/port fields and RouterOS JSON support.",
    inputSchema: {
      client: z.union([z.ipv4(), z.ipv6()]),
      destination: z.union([z.ipv4(), z.ipv6()]),
      protocol: z.enum(["tcp", "udp"]),
      dst_port: portNumber(),
      src_port: portNumber().optional(),
      connection_mark: z.string().min(1).optional(),
      interval_ms: z.number().int().min(250).max(5000).default(1000),
    },
    async handler(a, ctx) {
      const v6 = a.client.includes(":");
      if (v6 !== a.destination.includes(":")) return "Error: Address families must match.";
      const family = v6 ? "/ipv6" : "/ip";
      const fields = ["orig-bytes", "repl-bytes", "orig-packets", "repl-packets"];
      const where = new Cmd("where")
        .set("src-address", a.client)
        .raw("and")
        .set("dst-address", a.destination)
        .raw("and")
        .set("protocol", a.protocol)
        .raw("and")
        .set("dst-port", a.dst_port);
      if (a.src_port) where.raw("and").set("src-port", a.src_port);
      if (a.connection_mark) where.raw("and").set("connection-mark", a.connection_mark);
      const sample = () =>
        projectedRows(
          new Cmd(`${family} firewall connection print`),
          [".id", "connection-mark", ...fields],
          ctx,
          where,
        );
      const first = await sample();
      if (!first) return "Error: Connection table or requested fields unavailable.";
      if (!first.length) return "No matching connections.";
      if (first.length > 100)
        return "Error: More than 100 flows. Narrow by source port or connection mark.";
      const start = performance.now();
      await new Promise((resolve) => setTimeout(resolve, a.interval_ms));
      const last = await sample();
      const elapsed_ms = Math.round(performance.now() - start);
      if (!last || [...first, ...last].some((row) => !row[".id"]))
        return "Error: Connection counters or stable IDs unavailable.";
      const neighbors = await projectedRows(
        new Cmd(v6 ? "/ipv6 neighbor print" : "/ip arp print"),
        ["interface"],
        ctx,
        new Cmd("where").set("address", a.client),
      );
      const previous = new Map(first.map((row) => [row[".id"], row]));
      const links = new Map<string, Record<string, number | string>>();
      let matched = 0;
      for (const row of last) {
        const old = previous.get(row[".id"]);
        if (!old || row["connection-mark"] !== old["connection-mark"]) continue;
        matched++;
        const mark = row["connection-mark"] || "unmarked";
        const totals = links.get(mark) ?? {};
        for (const key of fields) {
          const from = Number(old[key]),
            to = Number(row[key]);
          const sum = Number(totals[key] ?? 0) + (to - from);
          totals[key] =
            !old[key] ||
            !row[key] ||
            !Number.isSafeInteger(from) ||
            !Number.isSafeInteger(to) ||
            !Number.isSafeInteger(sum)
              ? "unavailable"
              : to < from
                ? "reset"
                : sum;
        }
        links.set(mark, totals);
      }
      return JSON.stringify({
        elapsed_ms,
        matched,
        expired_or_changed: first.length - matched,
        new_or_changed: last.length - matched,
        client_interfaces: neighbors?.map((n) => n.interface) ?? "unavailable",
        by_connection_mark: Object.fromEntries(links),
      });
    },
  }),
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
      icmp_errors_use_inbound_interface_address: z.boolean().optional(),
      ipv4_fragment_time: routerUint32.optional(),
      ipv4_high_fragment_thresh: routerUint32
        .min(262145)
        .optional()
        .describe("IPv4 fragment memory threshold in bytes, strictly above 256 KiB."),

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
        "TCP timestamps mode: random-offset, enabled, or disabled.",
      ),
      max_neighbor_entries: routerUint32
        .min(1024)
        .optional()
        .describe("IPv4 ARP table limit. RouterOS 7.25+ accepts up to 2147483647."),
      arp_timeout: z.string().optional().describe("ARP entry timeout, e.g. '30s' or '1m'."),
      icmp_rate_limit: routerUint32
        .optional()
        .describe("Minimum interval between ICMP errors in milliseconds. Zero disables the limit."),
      icmp_rate_mask: z
        .string()
        .optional()
        .describe("Bitmask of ICMP types subject to rate limit."),
      route_cache: z.boolean().optional().describe("Enable route cache (RouterOS v6 / legacy)."),
      allow_fast_path: z.boolean().optional().describe("Allow IPv4 FastPath processing."),
      loose_tcp_tracking: z
        .boolean()
        .optional()
        .describe("Use update_connection_tracking_settings for this field."),
    },
    async handler(a, ctx) {
      if (a.loose_tcp_tracking !== undefined)
        return "Error: Supply loose_tcp_tracking to update_connection_tracking_settings.";
      const recent = recentFields.find((key) => a[key] !== undefined);
      const v7 = v7Fields.find((key) => a[key] !== undefined);
      const version =
        recent || v7 || a.route_cache !== undefined ? await routerOSVersion(ctx.device) : null;
      if (recent && isRouterOS7172(version)) return `Error: RouterOS 7.17.2 lacks ${recent}.`;
      if (version?.major === 6 && (recent || v7)) return `Error: RouterOS 6 lacks ${recent ?? v7}.`;
      if (a.route_cache !== undefined && version?.major !== 6)
        return "Error: route_cache requires RouterOS v6.";
      const limitError = await neighborLimitError(ctx, a.max_neighbor_entries);
      if (limitError) return limitError;
      ctx.info("Updating IPv4 settings");
      const cmd = new Cmd("/ip settings set")
        .bool(
          "icmp-errors-use-inbound-interface-address",
          a.icmp_errors_use_inbound_interface_address,
        )
        .opt("ipv4-fragment-time", a.ipv4_fragment_time)
        .opt("ipv4-high-fragment-thresh", a.ipv4_high_fragment_thresh)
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
        .build();

      if (cmd === "/ip settings set") return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IPv4 settings: ${result}`;

      const details = await executeMikrotikCommand("/ip settings print", ctx);
      if (
        a.max_neighbor_entries !== undefined &&
        parseKeyValues(details)["max-neighbor-entries"] !== String(a.max_neighbor_entries)
      )
        return "Error: IPv4 neighbor limit unconfirmed. Read get_ip_settings before retrying.";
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

  defineTool({
    name: "update_connection_tracking_settings",
    title: "Update Firewall Connection Tracking Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify IPv4 firewall connection-tracking settings (`/ip firewall connection tracking set`) — " +
      "enable/disable/auto mode, `loose_tcp_tracking`, `liberal_tcp_tracking`, and TCP/UDP/ICMP/generic timeouts. " +
      "Read current settings first with get_connection_tracking_settings.",
    inputSchema: {
      enabled: z.enum(["auto", "yes", "no"]).optional().describe("Connection tracking mode"),
      loose_tcp_tracking: z.boolean().optional().describe("Allow TCP connections without SYN"),
      max_entries: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Read-only. Query get_connection_tracking_settings instead."),
      liberal_tcp_tracking: z.boolean().optional(),
      tcp_close_wait_timeout: z.string().trim().min(1).optional(),
      tcp_last_ack_timeout: z.string().trim().min(1).optional(),
      tcp_max_retrans_timeout: z.string().trim().min(1).optional(),
      tcp_unacked_timeout: z.string().trim().min(1).optional(),
      tcp_established_timeout: z.string().optional().describe("e.g. '1d' or '1h'"),
      tcp_syn_sent_timeout: z.string().optional().describe("e.g. '5s'"),
      tcp_syn_received_timeout: z.string().optional().describe("e.g. '5s'"),
      tcp_fin_wait_timeout: z.string().optional().describe("e.g. '10s'"),
      tcp_time_wait_timeout: z.string().optional().describe("e.g. '10s'"),
      tcp_close_timeout: z.string().optional().describe("e.g. '10s'"),
      udp_timeout: z.string().optional().describe("e.g. '10s'"),
      udp_stream_timeout: z.string().optional().describe("e.g. '3m'"),
      icmp_timeout: z.string().optional().describe("e.g. '10s'"),
      generic_timeout: z.string().optional().describe("e.g. '10m'"),
    },
    async handler(a, ctx) {
      if (a.max_entries !== undefined) return "Error: max-entries is read-only.";
      ctx.info("Updating connection tracking settings");
      const cmd = new Cmd("/ip firewall connection tracking set")
        .opt("enabled", a.enabled)
        .bool("loose-tcp-tracking", a.loose_tcp_tracking)
        .bool("liberal-tcp-tracking", a.liberal_tcp_tracking)
        .opt("tcp-close-wait-timeout", a.tcp_close_wait_timeout)
        .opt("tcp-last-ack-timeout", a.tcp_last_ack_timeout)
        .opt("tcp-max-retrans-timeout", a.tcp_max_retrans_timeout)
        .opt("tcp-unacked-timeout", a.tcp_unacked_timeout)
        .opt("tcp-established-timeout", a.tcp_established_timeout)
        .opt("tcp-syn-sent-timeout", a.tcp_syn_sent_timeout)
        .opt("tcp-syn-received-timeout", a.tcp_syn_received_timeout)
        .opt("tcp-fin-wait-timeout", a.tcp_fin_wait_timeout)
        .opt("tcp-time-wait-timeout", a.tcp_time_wait_timeout)
        .opt("tcp-close-timeout", a.tcp_close_timeout)
        .opt("udp-timeout", a.udp_timeout)
        .opt("udp-stream-timeout", a.udp_stream_timeout)
        .opt("icmp-timeout", a.icmp_timeout)
        .opt("generic-timeout", a.generic_timeout)
        .build();
      if (cmd === "/ip firewall connection tracking set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update connection tracking settings: ${result}`;
      const details = await executeMikrotikCommand("/ip firewall connection tracking print", ctx);
      return `Connection tracking settings updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_firewall_connections",
    title: "List Active Firewall Connections",
    annotations: READ,
    description:
      "Inspect live IPv4 tracked connections (`/ip firewall connection print`) — see active " +
      "src/dst addresses, protocol, connection-mark, fasttrack flag, and bytes/packets, or get " +
      "a fast `count_only` total. Use detail, show_ids, tcp_state, assured and reply filters for targeted inspection. Always filter (by protocol, src/dst address, connection_mark, " +
      "or fasttrack_only) or set `count_only=true` on busy routers.",
    inputSchema: {
      ...connectionFilters,
    },
    async handler(a, ctx) {
      return readConnections("/ip", a, ctx);
    },
  }),
  defineTool({
    name: "list_ipv6_firewall_connections",
    title: "List IPv6 Firewall Connections",
    annotations: READ,
    description:
      "Read /ipv6 firewall connection print with exact protocol, ports, TCP state, marks and reply filters. Use count_only to count matching sessions and show_ids for stable IDs. Regex address filters apply to IPv6 address strings.",
    inputSchema: { ...connectionFilters },
    async handler(a, ctx) {
      return readConnections("/ipv6", a, ctx);
    },
  }),
  defineTool({
    name: "remove_firewall_connections",
    title: "Remove a Tracked Firewall Connection",
    annotations: DESTRUCTIVE,
    description:
      "Remove exactly one live IPv4 or IPv6 connection tracking entry by stable .id. Obtain a fresh ID via list_firewall_connections or list_ipv6_firewall_connections with show_ids=true. May interrupt traffic, including management sessions. No bulk deletion.",
    inputSchema: {
      family: z.enum(["ipv4", "ipv6"]),
      connection_id: z.string().regex(/^\*[0-9a-fA-F]+$/),
      confirm: z.boolean().describe("Explicitly confirm ending this connection"),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Set confirm=true only after reviewing the selected connection.";
      const path = a.family === "ipv6" ? "/ipv6 firewall connection" : "/ip firewall connection";
      const check = new Cmd(`${path} print count-only where`).set(".id", a.connection_id).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Connection expired or unavailable. Refresh the table.";
      const result = await executeMikrotikCommand(
        new Cmd(`${path} remove`).set("numbers", a.connection_id).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected connection removal.";
      // CHR can still report the removed ID on the first read. Never retry the removal.
      for (let attempt = 0; attempt < 7; attempt++) {
        const count = (await executeMikrotikCommand(check, ctx)).trim();
        if (count === "0")
          return "The selected connection is absent. New traffic can create a new entry.";
        if (count !== "1" || attempt === 6) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return "Error: Connection removal not confirmed.";
    },
  }),
];
