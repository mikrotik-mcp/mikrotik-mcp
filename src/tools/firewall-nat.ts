/** Firewall NAT rules — `/ip firewall nat`. */
import { isRouterOS725OrLater } from "../core/routeros-v6";
import {
  firewallListTimeout,
  clearableDscpMatch,
  dscpMatch,
  unsetProperties,
} from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  quoteValue,
  looksLikeError,
  isEmpty,
  placeBeforeError,
  Cmd,
  unsetFragments,
  quoted,
} from "../core/routeros";
import type { ToolContext } from "../core/context";
import { moveRuleToPosition, ruleResolver } from "./_resolve-rule-id";
import { firewallCreateFields, executeFirewallCreate, readCreatedRule } from "./_create-rule";

const resolveNatRuleId = ruleResolver("/ip firewall nat");

/** 7.17.2 can return zero matches for where protocol=udp even when get returns udp. */
async function natProperty(ctx: ToolContext, id: string, key: "action" | "protocol") {
  const read = new Cmd("/ip firewall nat get").set("number", id).set("value-name", key);
  return (await executeMikrotikCommand(`:put [${read.build()}]`, ctx)).trim();
}

/** Only endpoint-independent UDP translation stores the randomise-ports switch. */
export function natOptionsError(
  action: string,
  protocol: unknown,
  randomise: unknown,
  same: unknown,
) {
  if (same !== undefined && action !== "same")
    return "Error: same-not-by-dst requires action=same.";
  if (randomise !== undefined && action !== "endpoint-independent-nat")
    return "Error: randomise-ports requires action=endpoint-independent-nat.";
  if (action === "endpoint-independent-nat" && protocol !== "udp" && protocol !== "17")
    return "Error: endpoint-independent-nat requires protocol=udp.";
}

/** Shared update routine — used by update/enable/disable. */
async function updateNatRule(
  a: {
    rule_id: string;
    unset?: string[];
    chain?: string;
    action?: string;
    src_address?: string;
    dst_address?: string;
    src_port?: string;
    dst_port?: string;
    protocol?: string;
    in_interface?: string;
    out_interface?: string;
    in_interface_list?: string;
    out_interface_list?: string;
    src_address_list?: string;
    dst_address_list?: string;
    connection_mark?: string;
    connection_nat_state?: string;
    connection_state?: string;
    connection_type?: string;
    connection_bytes?: string;
    connection_limit?: string;
    connection_rate?: string;
    port?: string;
    src_mac_address?: string;
    packet_mark?: string;
    routing_mark?: string;
    src_address_type?: string;
    dst_address_type?: string;
    in_bridge_port?: string;
    out_bridge_port?: string;
    in_bridge_port_list?: string;
    out_bridge_port_list?: string;
    icmp_options?: string;
    ipsec_policy?: string;
    layer7_protocol?: string;
    content?: string;
    dscp?: string | number;
    priority?: string;
    tcp_flags?: string;
    tcp_mss?: string;
    packet_size?: string;
    dst_limit?: string;
    ingress_priority?: string | number;
    ipv4_options?: string;
    randomise_ports?: boolean;
    same_not_by_dst?: boolean;
    realm?: string;
    tos?: string;
    socks5_port?: number;
    socks5_server?: string;
    socksify_service?: string;
    limit?: string;
    nth?: string;
    psd?: string;
    random?: string;
    per_connection_classifier?: string;
    time?: string;
    ttl?: string;
    hotspot?: string;
    jump_target?: string;
    address_list?: string;
    address_list_timeout?: string;
    fragment?: boolean;
    to_addresses?: string;
    to_ports?: string;
    comment?: string;
    disabled?: boolean;
    log?: boolean;
    log_prefix?: string;
  },
  ctx: ToolContext,
): Promise<string> {
  if (
    (a.connection_state !== undefined ||
      a.connection_nat_state !== undefined ||
      a.tcp_flags !== undefined) &&
    (await isRouterOS725OrLater(ctx))
  )
    return "Error: NAT does not accept connection-state, connection-nat-state or tcp-flags.";
  ctx.info(`Updating NAT rule: rule_id=${a.rule_id}`);

  const updates: string[] = unsetFragments(a.unset);
  // Clearable string fields: undefined -> skip, "" -> `!field`, else `field=value`.
  const put = (key: string, val: string | number | undefined): void => {
    if (val === undefined) return;
    updates.push(val === "" ? `!${key}` : `${key}=${quoteValue(val)}`);
  };

  if (a.chain) updates.push(`chain=${quoteValue(a.chain)}`);
  if (a.action) updates.push(`action=${quoteValue(a.action)}`);
  put("src-address", a.src_address);
  put("dst-address", a.dst_address);
  put("src-port", a.src_port);
  put("dst-port", a.dst_port);
  put("protocol", a.protocol);
  put("in-interface", a.in_interface);
  put("out-interface", a.out_interface);
  put("in-interface-list", a.in_interface_list);
  put("out-interface-list", a.out_interface_list);
  put("src-address-list", a.src_address_list);
  put("dst-address-list", a.dst_address_list);
  put("connection-mark", a.connection_mark);
  put("connection-nat-state", a.connection_nat_state);
  put("connection-state", a.connection_state);
  put("connection-type", a.connection_type);
  put("connection-bytes", a.connection_bytes);
  put("connection-limit", a.connection_limit);
  put("connection-rate", a.connection_rate);
  put("port", a.port);
  put("src-mac-address", a.src_mac_address);
  put("packet-mark", a.packet_mark);
  put("routing-mark", a.routing_mark);
  put("src-address-type", a.src_address_type);
  put("dst-address-type", a.dst_address_type);
  put("in-bridge-port", a.in_bridge_port);
  put("out-bridge-port", a.out_bridge_port);
  put("in-bridge-port-list", a.in_bridge_port_list);
  put("out-bridge-port-list", a.out_bridge_port_list);
  put("icmp-options", a.icmp_options);
  put("ipsec-policy", a.ipsec_policy);
  put("layer7-protocol", a.layer7_protocol);
  put("content", a.content);
  put("dscp", a.dscp);
  put("priority", a.priority);
  put("tcp-flags", a.tcp_flags);
  put("tcp-mss", a.tcp_mss);
  put("packet-size", a.packet_size);
  put("dst-limit", a.dst_limit);
  put("ingress-priority", a.ingress_priority);
  put("ipv4-options", a.ipv4_options);
  if (a.randomise_ports !== undefined)
    updates.push(`randomise-ports=${a.randomise_ports ? "yes" : "no"}`);
  if (a.same_not_by_dst !== undefined)
    updates.push(`same-not-by-dst=${a.same_not_by_dst ? "yes" : "no"}`);
  put("realm", a.realm);
  put("tos", a.tos);
  if (a.socks5_port !== undefined) updates.push(`socks5-port=${quoteValue(a.socks5_port)}`);
  put("socks5-server", a.socks5_server);
  put("socksify-service", a.socksify_service);
  put("limit", a.limit);
  put("nth", a.nth);
  put("psd", a.psd);
  put("random", a.random);
  put("per-connection-classifier", a.per_connection_classifier);
  put("time", a.time);
  put("ttl", a.ttl);
  put("hotspot", a.hotspot);
  put("jump-target", a.jump_target);
  put("address-list", a.address_list);
  put("address-list-timeout", a.address_list_timeout);
  if (a.fragment !== undefined) updates.push(`fragment=${a.fragment ? "yes" : "no"}`);
  put("to-addresses", a.to_addresses);
  put("to-ports", a.to_ports);
  if (a.comment !== undefined) updates.push(`comment=${quoteValue(a.comment)}`);
  if (a.disabled !== undefined) updates.push(`disabled=${a.disabled ? "yes" : "no"}`);
  if (updates.length === 0 && a.log === undefined && a.log_prefix === undefined)
    return "No updates specified.";

  const id = await resolveNatRuleId(a.rule_id, ctx);
  if (!id) return `NAT rule '${a.rule_id}' not found.`;
  if (
    a.action === "endpoint-independent-nat" ||
    (!a.action && (a.protocol !== undefined || a.unset?.includes("protocol"))) ||
    a.randomise_ports !== undefined ||
    a.same_not_by_dst !== undefined
  ) {
    const action = a.action ?? (await natProperty(ctx, id, "action"));
    const protocol =
      action === "endpoint-independent-nat" && !a.unset?.includes("protocol")
        ? (a.protocol ?? (await natProperty(ctx, id, "protocol")))
        : undefined;
    const issue = natOptionsError(action, protocol, a.randomise_ports, a.same_not_by_dst);
    if (issue) return issue;
  }
  const cmd = new Cmd("/ip firewall nat set")
    .raw(id)
    .raw(updates.join(" "))
    .bool("log", a.log)
    .opt("log-prefix", a.log_prefix)
    .build();
  const result = await executeMikrotikCommand(cmd, ctx);
  if (looksLikeError(result)) return `Failed to update NAT rule: ${result}`;

  const details = await executeMikrotikCommand(
    `/ip firewall nat print detail where .id=${id}`,
    ctx,
  );
  return `NAT rule updated successfully:\n\n${details}`;
}

const NatAction = z.enum([
  "accept",
  "add-dst-to-address-list",
  "add-src-to-address-list",
  "dst-nat",
  "endpoint-independent-nat",
  "jump",
  "log",
  "masquerade",
  "netmap",
  "passthrough",
  "redirect",
  "return",
  "same",
  "socksify",
  "src-nat",
]);

export const firewallNatTools: ToolModule = [
  defineTool({
    name: "count_established_tcp_connections",
    title: "Count Established TCP Connections to an IPv4 Service",
    annotations: READ,
    description:
      "Count established IPv4 TCP connections to a service by its actual backend address and port, including direct and destination-NAT clients. Reads RouterOS connection tracking without returning client addresses. This is a point-in-time count of tracked connections.",
    inputSchema: { address: z.ipv4(), port: z.number().int().min(1).max(65535) },
    async handler({ address, port }, ctx) {
      const base =
        "/ip firewall connection print count-only where protocol=tcp tcp-state=established";
      // Older RouterOS parses both branches and expects a port after a bare IP.
      const split = new Cmd(base)
        .raw(`reply-src-address=${quoted(address)}`)
        .set("reply-src-port", port)
        .build();
      const combined = new Cmd(base).set("reply-src-address", `${address}:${port}`).build();
      // Older RouterOS tables report one address:port property. Inspect a tracked
      // TCP row first so an unsupported filter cannot silently report zero clients.
      const cmd = new Cmd(
        ":local sample [:pick [/ip firewall connection find where protocol=tcp tcp-state=established] 0];",
      )
        .raw(
          ":if ([:len $sample]=0) do={:put 0} else={:local row [/ip firewall connection get $sample];",
        )
        .raw(`:if ([:len [:tostr ($row->"reply-src-port")]]>0) do={${split}} else={`)
        .raw(
          `:if ([:typeof [:find [:tostr ($row->"reply-src-address")] ":"]]="num") do={${combined}} else={:put "unknown"}}}`,
        )
        .build();
      const reply = (await executeMikrotikCommand(cmd, ctx)).trim();
      if (!/^\d+$/.test(reply) || !Number.isSafeInteger(Number(reply))) {
        return { isError: true, text: "Unable to verify the established TCP connection count." };
      }
      return {
        text: `Established TCP connections: ${reply}`,
        structuredContent: { count: Number(reply) },
      };
    },
  }),
  defineTool({
    name: "create_nat_rule",
    title: "Create IPv4 Firewall NAT Rule",
    annotations: WRITE,
    description:
      "Creates an IPv4 NAT rule (`/ip firewall nat add`) — the address-translation table for outbound masquerade or source NAT (chain=srcnat: actions masquerade, src-nat, netmap, same) and for port-forwarding or destination NAT (chain=dstnat: actions dst-nat, redirect, netmap, same). " +
      "Both chains support endpoint-independent-nat with protocol=udp. Only this action accepts randomise_ports. " +
      "For accept/drop/reject packet filtering use create_filter_rule; for IPv6 NAT use create_ipv6_nat_rule. " +
      "Returns the created rule's detail including its `.id`. " +
      'to_addresses: single IP or range e.g. "10.0.0.1" or "10.0.0.1-10.0.0.10". ' +
      'to_ports: single port or range e.g. "8080" or "8080-8090". ' +
      'place_before: rule number or ID (*N) to insert before e.g. "0" or "*3".',
    inputSchema: {
      dst_limit: z.string().trim().min(1).optional(),
      ingress_priority: dscpMatch.optional(),
      ipv4_options: z.string().trim().min(1).optional(),
      randomise_ports: z
        .boolean()
        .optional()
        .describe("Randomize translated UDP ports for endpoint-independent-nat only."),
      same_not_by_dst: z.boolean().optional(),
      realm: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      socks5_port: z.number().int().min(1).max(65535).optional(),
      socks5_server: z.string().trim().min(1).optional(),
      socksify_service: z.string().trim().min(1).optional(),

      chain: z.string().trim().min(1).max(64).describe("Built-in or custom chain name"),
      action: NatAction,
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      protocol: z.string().optional(),
      in_interface: z.string().optional().describe('Negatable, e.g. "!ether1"'),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional().describe('Interface list, e.g. "WAN" or "!LAN"'),
      out_interface_list: z.string().optional(),
      src_address_list: z.string().optional().describe('Match src in a named list; negate "!name"'),
      dst_address_list: z.string().optional().describe('Match dst in a named list; negate "!name"'),
      connection_mark: z.string().optional(),
      connection_nat_state: z.string().optional().describe('"srcnat" / "dstnat" / "!dstnat"'),
      connection_state: z
        .string()
        .optional()
        .describe('Match conn state, e.g. "new" / "established,related" / "!invalid"'),
      connection_type: z
        .string()
        .optional()
        .describe('Match helper-detected conn type, e.g. "ftp" / "sip"'),
      connection_bytes: z.string().optional().describe('Total conn bytes range, e.g. "1000000-"'),
      connection_limit: z.string().optional().describe('Per-address conn limit, e.g. "100,32"'),
      connection_rate: z.string().optional().describe('Conn rate range, e.g. "0-100k"'),
      port: z.string().optional().describe("Match src OR dst port (any protocol with ports)"),
      src_mac_address: z.string().optional().describe('Source MAC, negate "!AA:BB:.."'),
      packet_mark: z.string().optional().describe("Match a packet mark set in mangle"),
      routing_mark: z.string().optional().describe("Match a routing mark set in mangle"),
      src_address_type: z.string().optional().describe('"unicast" / "local" / "broadcast" / etc.'),
      dst_address_type: z.string().optional().describe('"unicast" / "local" / "broadcast" / etc.'),
      in_bridge_port: z.string().optional().describe("Ingress bridge port (bridge-filtered)"),
      out_bridge_port: z.string().optional().describe("Egress bridge port (bridge-filtered)"),
      in_bridge_port_list: z.string().optional().describe("Ingress bridge port list"),
      out_bridge_port_list: z.string().optional().describe("Egress bridge port list"),
      icmp_options: z.string().optional().describe('ICMP type:code, e.g. "8:0"'),
      ipsec_policy: z.string().optional().describe('e.g. "in,ipsec" / "out,none"'),
      layer7_protocol: z.string().optional().describe("Name of an /ip firewall layer7-protocol"),
      content: z.string().optional().describe("Match a literal string in the packet payload"),
      dscp: dscpMatch.optional().describe("DSCP value 0-63"),
      priority: z.string().optional().describe("Match packet priority (queue/VLAN)"),
      tcp_flags: z.string().optional().describe('e.g. "syn,!ack"'),
      tcp_mss: z.string().optional().describe('TCP MSS range, e.g. "1440-1500"'),
      packet_size: z.string().optional().describe('Packet size range, e.g. "1500" or "0-500"'),
      limit: z.string().optional().describe('Rate limit, e.g. "10,5:packet"'),
      nth: z.string().optional().describe('Every Nth packet, e.g. "2,0"'),
      psd: z.string().optional().describe("Port-scan detection params"),
      random: z
        .string()
        .optional()
        .describe("Match packet randomly with given probability % (1-99)"),
      per_connection_classifier: z
        .string()
        .optional()
        .describe('PCC classifier, e.g. "both-addresses:2/0"'),
      time: z.string().optional().describe('Time/day matcher, e.g. "8h-16h,mon,tue,wed,thu,fri"'),
      ttl: z.string().optional().describe('IP TTL matcher, e.g. "equal:64"'),
      hotspot: z.string().optional().describe('Hotspot state, e.g. "auth" / "!auth"'),
      jump_target: z.string().optional().describe("Target chain name when action=jump"),
      address_list: z
        .string()
        .optional()
        .describe("List name for action=add-src-to-address-list / add-dst-to-address-list"),
      address_list_timeout: firewallListTimeout.optional(),
      fragment: z.boolean().optional().describe("Match non-first IP fragments"),
      to_addresses: z
        .string()
        .optional()
        .describe('Single IP or range e.g. "10.0.0.1" or "10.0.0.1-10.0.0.10"'),
      to_ports: z.string().optional().describe('Single port or range e.g. "8080" or "8080-8090"'),
      comment: z.string().optional(),
      ...firewallCreateFields,
      place_before: z
        .string()
        .optional()
        .describe('Rule number or ID (*N) to insert before e.g. "0" or "*3"'),
    },
    async handler(a, ctx) {
      if (
        (a.connection_state !== undefined ||
          a.connection_nat_state !== undefined ||
          a.tcp_flags !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: NAT does not accept connection-state, connection-nat-state or tcp-flags.";
      ctx.info(`Creating NAT rule: chain=${a.chain}, action=${a.action}`);

      let protocol = a.protocol;
      if (a.action === "endpoint-independent-nat" && protocol === undefined && a.copy_from)
        protocol = await natProperty(ctx, a.copy_from, "protocol");
      const issue = natOptionsError(a.action, protocol, a.randomise_ports, a.same_not_by_dst);
      if (issue) return issue;
      // Validate action based on chain
      const srcnatActions = [
        "endpoint-independent-nat",
        "add-src-to-address-list",
        "add-dst-to-address-list",
        "accept",
        "drop",
        "masquerade",
        "src-nat",
        "same",
        "netmap",
        "jump",
        "return",
        "log",
        "passthrough",
      ];
      const dstnatActions = [
        "endpoint-independent-nat",
        "add-src-to-address-list",
        "add-dst-to-address-list",
        "socksify",
        "accept",
        "drop",
        "dst-nat",
        "jump",
        "return",
        "log",
        "passthrough",
        "redirect",
        "netmap",
        "same",
      ];

      if (a.chain === "srcnat" && !srcnatActions.includes(a.action)) {
        return `Error: Invalid action '${a.action}' for srcnat. Must be one of: ${srcnatActions.join(", ")}`;
      } else if (a.chain === "dstnat" && !dstnatActions.includes(a.action)) {
        return `Error: Invalid action '${a.action}' for dstnat. Must be one of: ${dstnatActions.join(", ")}`;
      }

      const cmd = new Cmd("/ip firewall nat add")
        .set("chain", a.chain)
        .set("action", a.action)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-port", a.src_port)
        .opt("dst-port", a.dst_port)
        .opt("protocol", a.protocol)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-address-list", a.src_address_list)
        .opt("dst-address-list", a.dst_address_list)
        .opt("connection-mark", a.connection_mark)
        .opt("connection-nat-state", a.connection_nat_state)
        .opt("connection-state", a.connection_state)
        .opt("connection-type", a.connection_type)
        .opt("connection-bytes", a.connection_bytes)
        .opt("connection-limit", a.connection_limit)
        .opt("connection-rate", a.connection_rate)
        .opt("port", a.port)
        .opt("src-mac-address", a.src_mac_address)
        .opt("packet-mark", a.packet_mark)
        .opt("routing-mark", a.routing_mark)
        .opt("src-address-type", a.src_address_type)
        .opt("dst-address-type", a.dst_address_type)
        .opt("in-bridge-port", a.in_bridge_port)
        .opt("out-bridge-port", a.out_bridge_port)
        .opt("in-bridge-port-list", a.in_bridge_port_list)
        .opt("out-bridge-port-list", a.out_bridge_port_list)
        .opt("icmp-options", a.icmp_options)
        .opt("ipsec-policy", a.ipsec_policy)
        .opt("layer7-protocol", a.layer7_protocol)
        .opt("content", a.content)
        .opt("dscp", a.dscp)
        .opt("priority", a.priority)
        .opt("tcp-flags", a.tcp_flags)
        .opt("tcp-mss", a.tcp_mss)
        .opt("packet-size", a.packet_size)
        .opt("dst-limit", a.dst_limit)
        .opt("ingress-priority", a.ingress_priority)
        .opt("ipv4-options", a.ipv4_options)
        .bool("randomise-ports", a.randomise_ports)
        .bool("same-not-by-dst", a.same_not_by_dst)
        .opt("realm", a.realm)
        .opt("tos", a.tos)
        .opt("socks5-port", a.socks5_port)
        .opt("socks5-server", a.socks5_server)
        .opt("socksify-service", a.socksify_service)
        .opt("limit", a.limit)
        .opt("nth", a.nth)
        .opt("psd", a.psd)
        .opt("random", a.random)
        .opt("per-connection-classifier", a.per_connection_classifier)
        .opt("time", a.time)
        .opt("ttl", a.ttl)
        .opt("hotspot", a.hotspot)
        .opt("jump-target", a.jump_target)
        .opt("address-list", a.address_list)
        .opt("address-list-timeout", a.address_list_timeout)
        .bool("fragment", a.fragment)
        .opt("to-addresses", a.to_addresses)
        .opt("to-ports", a.to_ports)
        .opt("comment", a.comment);
      const result = await executeFirewallCreate("/ip firewall nat", cmd, ctx, a);

      const trimmed = result.trim();

      // A device error (e.g. a bad place-before) — surface it, never "created".
      if (looksLikeError(trimmed)) {
        const hint = placeBeforeError(trimmed, a.place_before);
        return `Failed to create NAT rule: ${hint ?? trimmed}`;
      }

      if (a.preview) return result;
      return readCreatedRule("/ip firewall nat", trimmed, "NAT rule", ctx, a.place_before);
    },
  }),

  defineTool({
    name: "list_nat_rules",
    title: "List IPv4 Firewall NAT Rules",
    annotations: READ,
    description:
      "Lists IPv4 NAT rules (`/ip firewall nat print`) — returns all srcnat and dstnat rules, optionally filtered by chain, action, address, protocol, or interface. " +
      "Use get_firewall_rule_counters for stable .ids, comment lookups and traffic counters. " +
      "For IPv6 NAT rules use list_ipv6_nat_rules; for IPv4 filter rules use list_filter_rules.",
    inputSchema: {
      chain_filter: z.string().optional(),
      action_filter: z.string().optional(),
      src_address_filter: z.string().optional(),
      dst_address_filter: z.string().optional(),
      dst_port_filter: z
        .string()
        .regex(/^[0-9,-]+$/)
        .optional()
        .describe("Substring of the configured dst-port expression, e.g. 1080"),
      protocol_filter: z.string().optional(),
      interface_filter: z.string().optional(),
      comment_filter: z.string().optional().describe("Partial comment match (regex/substring)"),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
      show_ids: z
        .boolean()
        .default(false)
        .describe("Include stable RouterOS `.id` values (`show-ids`) for update/move/place-before"),
    },
    async handler(a, ctx) {
      ctx.info(
        `Listing NAT rules with filters: chain=${a.chain_filter}, action=${a.action_filter}`,
      );

      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoteValue(a.chain_filter)}`);
      if (a.action_filter) filters.push(`action=${quoteValue(a.action_filter)}`);
      if (a.src_address_filter) filters.push(`src-address~${quoted(a.src_address_filter)}`);
      if (a.dst_address_filter) filters.push(`dst-address~${quoted(a.dst_address_filter)}`);
      if (a.dst_port_filter) filters.push(`dst-port~${quoted(a.dst_port_filter)}`);
      if (a.protocol_filter) filters.push(`protocol=${quoteValue(a.protocol_filter)}`);
      if (a.interface_filter) {
        filters.push(
          `(in-interface~${quoted(a.interface_filter)} or out-interface~${quoted(a.interface_filter)})`,
        );
      }
      if (a.comment_filter) filters.push(`comment~${quoted(a.comment_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");

      const showIds = a.show_ids ? " show-ids" : "";
      const result = await executeMikrotikCommand(
        `/ip firewall nat print${showIds}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No NAT rules found matching the criteria."
        : `NAT RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_nat_rule",
    title: "Get IPv4 Firewall NAT Rule Details",
    annotations: READ,
    description:
      "Fetches full detail for a single IPv4 NAT rule (`/ip firewall nat print detail where .id=<rule_id>`). " +
      "Returns chain, action, address matchers, port matchers, to-addresses, to-ports, and rule flags for that rule. " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0". ' +
      "To list all rules use list_nat_rules; for IPv6 NAT use get_ipv6_nat_rule.",
    inputSchema: {
      rule_id: z.string().describe('Rule ID from list output e.g. "*1" or "0"'),
    },
    async handler(a, ctx) {
      ctx.info(`Getting NAT rule details: rule_id=${a.rule_id}`);

      const id = await resolveNatRuleId(a.rule_id, ctx);
      if (!id) return `NAT rule '${a.rule_id}' not found.`;

      const result = await executeMikrotikCommand(
        `/ip firewall nat print detail where .id=${id}`,
        ctx,
      );
      return isEmpty(result)
        ? `NAT rule '${a.rule_id}' not found.`
        : `NAT RULE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_nat_rule",
    title: "Update IPv4 Firewall NAT Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies fields of an existing IPv4 NAT rule (`/ip firewall nat set`) without recreating it. " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0"; returns the updated rule\'s full detail. ' +
      "For IPv6 NAT use update_ipv6_nat_rule; to toggle enabled state only use enable_nat_rule or disable_nat_rule. " +
      'to_addresses: single IP or range e.g. "10.0.0.1" or "10.0.0.1-10.0.0.10". ' +
      'to_ports: single port or range e.g. "8080" or "8080-8090". ' +
      'Pass "" to clear an optional field.',
    inputSchema: {
      dst_limit: z.string().trim().min(1).optional(),
      ingress_priority: clearableDscpMatch.optional(),
      ipv4_options: z.string().trim().min(1).optional(),
      randomise_ports: z
        .boolean()
        .optional()
        .describe("Randomize translated UDP ports for endpoint-independent-nat only."),
      same_not_by_dst: z.boolean().optional(),
      realm: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      socks5_port: z.number().int().min(1).max(65535).optional(),
      socks5_server: z.string().trim().min(1).optional(),
      socksify_service: z.string().trim().min(1).optional(),

      unset: unsetProperties,
      rule_id: z.string(),
      chain: z.string().optional(),
      action: NatAction.optional(),
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      protocol: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_address_list: z.string().optional().describe('Negate with "!name"'),
      dst_address_list: z.string().optional().describe('Negate with "!name"'),
      connection_mark: z.string().optional(),
      connection_nat_state: z.string().optional(),
      connection_state: z.string().optional(),
      connection_type: z.string().optional(),
      connection_bytes: z.string().optional(),
      connection_limit: z.string().optional(),
      connection_rate: z.string().optional(),
      port: z.string().optional(),
      src_mac_address: z.string().optional(),
      packet_mark: z.string().optional(),
      routing_mark: z.string().optional(),
      src_address_type: z.string().optional(),
      dst_address_type: z.string().optional(),
      in_bridge_port: z.string().optional(),
      out_bridge_port: z.string().optional(),
      in_bridge_port_list: z.string().optional(),
      out_bridge_port_list: z.string().optional(),
      icmp_options: z.string().optional(),
      ipsec_policy: z.string().optional(),
      layer7_protocol: z.string().optional(),
      content: z.string().optional(),
      dscp: clearableDscpMatch.optional(),
      priority: z.string().optional(),
      tcp_flags: z.string().optional(),
      tcp_mss: z.string().optional(),
      packet_size: z.string().optional(),
      limit: z.string().optional(),
      nth: z.string().optional(),
      psd: z.string().optional(),
      random: z.string().optional(),
      per_connection_classifier: z.string().optional(),
      time: z.string().optional(),
      ttl: z.string().optional(),
      hotspot: z.string().optional(),
      jump_target: z.string().optional(),
      address_list: z.string().optional(),
      address_list_timeout: firewallListTimeout.optional(),
      fragment: z.boolean().optional(),
      to_addresses: z.string().optional(),
      to_ports: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      log: z.boolean().optional(),
      log_prefix: z.string().optional(),
    },
    async handler(a, ctx) {
      return updateNatRule(a, ctx);
    },
  }),

  defineTool({
    name: "remove_nat_rule",
    title: "Remove IPv4 Firewall NAT Rule",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv4 NAT rule (`/ip firewall nat remove`). " +
      "Verifies existence with a count-only check before deleting; returns an error if the rule is not found. " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0". ' +
      "To disable without deleting use disable_nat_rule; for IPv6 NAT use remove_ipv6_nat_rule.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing NAT rule: rule_id=${a.rule_id}`);

      const id = await resolveNatRuleId(a.rule_id, ctx);
      if (!id) return `NAT rule '${a.rule_id}' not found.`;

      const result = await executeMikrotikCommand(`/ip firewall nat remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove NAT rule: ${result}`;
      return `NAT rule '${a.rule_id}' (${id}) removed successfully.`;
    },
  }),

  defineTool({
    name: "move_nat_rule",
    title: "Move IPv4 Firewall NAT Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Reorders an IPv4 NAT rule within the NAT chain (`/ip firewall nat move`). " +
      "NAT rules are evaluated top to bottom and the first match wins, so position matters. " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0"; destination is the 0-based target position index. ' +
      "For filter rule reordering use move_filter_rule; for IPv6 NAT reordering use move_ipv6_nat_rule.",
    inputSchema: {
      rule_id: z.string(),
      destination: z.number().int().min(0).describe("0-based target position index"),
    },
    async handler(a, ctx) {
      ctx.info(`Moving NAT rule: rule_id=${a.rule_id} to position ${a.destination}`);

      const id = await resolveNatRuleId(a.rule_id, ctx);
      if (!id) return `NAT rule '${a.rule_id}' not found.`;

      const problem = await moveRuleToPosition("/ip firewall nat", id, a.destination, ctx);
      if (problem) return problem;
      return `NAT rule '${a.rule_id}' (${id}) moved to position ${a.destination}.`;
    },
  }),

  defineTool({
    name: "enable_nat_rule",
    title: "Enable IPv4 Firewall NAT Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-enables a disabled IPv4 NAT rule (`/ip firewall nat set disabled=no`). " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0"; returns the updated rule detail. ' +
      "To disable use disable_nat_rule; to edit other fields use update_nat_rule; for IPv6 NAT use enable_ipv6_nat_rule.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateNatRule({ rule_id: a.rule_id, disabled: false }, ctx);
    },
  }),

  defineTool({
    name: "disable_nat_rule",
    title: "Disable IPv4 Firewall NAT Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables an active IPv4 NAT rule without removing it (`/ip firewall nat set disabled=yes`). " +
      'rule_id takes the `.id` from list_nat_rules e.g. "*1" or "0"; returns the updated rule detail after disabling. ' +
      "To re-enable use enable_nat_rule; to permanently delete use remove_nat_rule; for IPv6 NAT use disable_ipv6_nat_rule.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateNatRule({ rule_id: a.rule_id, disabled: true }, ctx);
    },
  }),
];
