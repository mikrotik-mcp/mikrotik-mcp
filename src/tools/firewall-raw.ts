/** IPv4 firewall raw rules — `/ip firewall raw`. */
import { clearableDscpMatch, dscpMatch, unsetProperties } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  quoteValue,
  looksLikeError,
  isEmpty,
  hasConsoleError,
  Cmd,
  unsetFragments,
  quoted,
} from "../core/routeros";
import type { ToolContext } from "../core/context";
import { ruleResolver } from "./_resolve-rule-id";
import { rulePreview, executeRuleCreate, readCreatedRule } from "./_create-rule";

const resolveRuleId = ruleResolver("/ip firewall raw");

async function updateRawRule(
  a: {
    rule_id: string;
    unset?: string[];
    chain?: string;
    action?: string;
    src_address?: string;
    dst_address?: string;
    src_port?: string;
    dst_port?: string;
    port?: string;
    protocol?: string;
    in_interface?: string;
    out_interface?: string;
    in_interface_list?: string;
    out_interface_list?: string;
    src_address_list?: string;
    dst_address_list?: string;
    src_address_type?: string;
    dst_address_type?: string;
    src_mac_address?: string;
    tcp_flags?: string;
    tcp_mss?: string;
    packet_size?: string;
    dscp?: string | number;
    ipsec_policy?: string;
    in_bridge_port?: string;
    in_bridge_port_list?: string;
    out_bridge_port?: string;
    out_bridge_port_list?: string;
    tos?: string;
    tls_host?: string;
    content?: string;
    dst_limit?: string;
    fragment?: boolean;
    hotspot?: string;
    icmp_options?: string;
    ingress_priority?: string | number;
    ipv4_options?: string;
    nth?: string;
    packet_mark?: string;
    per_connection_classifier?: string;
    priority?: string;
    psd?: string;
    random?: string;
    time?: string;
    ttl?: string;
    limit?: string;
    jump_target?: string;
    address_list?: string;
    address_list_timeout?: string;
    comment?: string;
    disabled?: boolean;
    log?: boolean;
    log_prefix?: string;
  },
  ctx: ToolContext,
): Promise<string> {
  ctx.info(`Updating IPv4 firewall raw rule: rule_id=${a.rule_id}`);

  const updates: string[] = unsetFragments(a.unset);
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
  put("port", a.port);
  put("protocol", a.protocol);
  put("in-interface", a.in_interface);
  put("out-interface", a.out_interface);
  put("in-interface-list", a.in_interface_list);
  put("out-interface-list", a.out_interface_list);
  put("src-address-list", a.src_address_list);
  put("dst-address-list", a.dst_address_list);
  put("src-address-type", a.src_address_type);
  put("dst-address-type", a.dst_address_type);
  put("src-mac-address", a.src_mac_address);
  put("tcp-flags", a.tcp_flags);
  put("tcp-mss", a.tcp_mss);
  put("packet-size", a.packet_size);
  put("dscp", a.dscp);
  put("ipsec-policy", a.ipsec_policy);
  put("in-bridge-port", a.in_bridge_port);
  put("in-bridge-port-list", a.in_bridge_port_list);
  put("out-bridge-port", a.out_bridge_port);
  put("out-bridge-port-list", a.out_bridge_port_list);
  put("tos", a.tos);
  put("tls-host", a.tls_host);
  put("content", a.content);
  put("dst-limit", a.dst_limit);
  if (a.fragment !== undefined) updates.push(`fragment=${a.fragment ? "yes" : "no"}`);
  put("hotspot", a.hotspot);
  put("icmp-options", a.icmp_options);
  put("ingress-priority", a.ingress_priority);
  put("ipv4-options", a.ipv4_options);
  put("nth", a.nth);
  put("packet-mark", a.packet_mark);
  put("per-connection-classifier", a.per_connection_classifier);
  put("priority", a.priority);
  put("psd", a.psd);
  put("random", a.random);
  put("time", a.time);
  put("ttl", a.ttl);
  put("limit", a.limit);
  put("jump-target", a.jump_target);
  put("address-list", a.address_list);
  put("address-list-timeout", a.address_list_timeout);
  if (a.comment !== undefined) updates.push(`comment=${quoteValue(a.comment)}`);
  if (a.disabled !== undefined) updates.push(`disabled=${a.disabled ? "yes" : "no"}`);
  if (updates.length === 0 && a.log === undefined && a.log_prefix === undefined)
    return "No updates specified.";

  const id = await resolveRuleId(a.rule_id, ctx);
  if (!id) return `IPv4 raw rule '${a.rule_id}' not found.`;

  const cmd = new Cmd("/ip firewall raw set")
    .raw(id)
    .raw(updates.join(" "))
    .bool("log", a.log)
    .opt("log-prefix", a.log_prefix)
    .build();
  const result = await executeMikrotikCommand(cmd, ctx);
  if (looksLikeError(result)) return `Failed to update IPv4 firewall raw rule: ${result}`;

  const details = await executeMikrotikCommand(
    `/ip firewall raw print detail where .id=${id}`,
    ctx,
  );
  return `IPv4 firewall raw rule updated successfully:\n\n${details}`;
}

const RawAction = z.enum([
  "accept",
  "add-dst-to-address-list",
  "add-src-to-address-list",
  "drop",
  "jump",
  "log",
  "notrack",
  "passthrough",
  "return",
]);

export const firewallRawTools: ToolModule = [
  defineTool({
    name: "create_raw_rule",
    title: "Create IPv4 Firewall Raw Rule",
    annotations: WRITE,
    description:
      "Creates an IPv4 firewall raw rule (`/ip firewall raw add`) — the pre-connection-tracking " +
      "table for IPv4 traffic. Use to drop DDoS/spoofed traffic cheaply before conntrack (`action=drop`) " +
      "or to exempt flows from connection tracking (`action=notrack`). " +
      "For IPv6 raw rules use create_ipv6_raw_rule. Supports `place_before` with a stable `.id`.",
    inputSchema: {
      in_bridge_port: z.string().trim().min(1).optional(),
      in_bridge_port_list: z.string().trim().min(1).optional(),
      out_bridge_port: z.string().trim().min(1).optional(),
      out_bridge_port_list: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      tls_host: z.string().trim().min(1).optional(),
      content: z.string().trim().min(1).optional(),
      dst_limit: z.string().trim().min(1).optional(),
      fragment: z.boolean().optional(),
      hotspot: z.string().trim().min(1).optional(),
      icmp_options: z.string().trim().min(1).optional(),
      ingress_priority: dscpMatch.optional(),
      ipv4_options: z.string().trim().min(1).optional(),
      nth: z.string().trim().min(1).optional(),
      packet_mark: z.string().trim().min(1).optional(),
      per_connection_classifier: z.string().trim().min(1).optional(),
      priority: z.string().trim().min(1).optional(),
      psd: z.string().trim().min(1).optional(),
      random: z.string().trim().min(1).optional(),
      time: z.string().trim().min(1).optional(),
      ttl: z.string().trim().min(1).optional(),

      chain: z.string().describe("Chain: 'prerouting', 'output', or a custom chain"),
      action: RawAction,
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      port: z.string().optional(),
      protocol: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_address_list: z.string().optional(),
      dst_address_list: z.string().optional(),
      src_address_type: z.string().optional(),
      dst_address_type: z.string().optional(),
      src_mac_address: z.string().optional(),
      tcp_flags: z.string().optional(),
      tcp_mss: z.string().optional(),
      packet_size: z.string().optional(),
      dscp: dscpMatch.optional(),
      ipsec_policy: z.string().optional(),
      limit: z.string().optional(),
      jump_target: z.string().optional(),
      address_list: z.string().optional(),
      address_list_timeout: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      log: z.boolean().default(false),
      log_prefix: z.string().optional(),
      preview: rulePreview,
      place_before: z.string().optional().describe("Rule ID to insert this rule before, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating IPv4 firewall raw rule: chain=${a.chain}, action=${a.action}`);
      const cmd = new Cmd("/ip firewall raw add")
        .set("chain", a.chain)
        .set("action", a.action)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-port", a.src_port)
        .opt("dst-port", a.dst_port)
        .opt("port", a.port)
        .opt("protocol", a.protocol)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-address-list", a.src_address_list)
        .opt("dst-address-list", a.dst_address_list)
        .opt("src-address-type", a.src_address_type)
        .opt("dst-address-type", a.dst_address_type)
        .opt("src-mac-address", a.src_mac_address)
        .opt("tcp-flags", a.tcp_flags)
        .opt("tcp-mss", a.tcp_mss)
        .opt("packet-size", a.packet_size)
        .opt("dscp", a.dscp)
        .opt("ipsec-policy", a.ipsec_policy)
        .opt("in-bridge-port", a.in_bridge_port)
        .opt("in-bridge-port-list", a.in_bridge_port_list)
        .opt("out-bridge-port", a.out_bridge_port)
        .opt("out-bridge-port-list", a.out_bridge_port_list)
        .opt("tos", a.tos)
        .opt("tls-host", a.tls_host)
        .opt("content", a.content)
        .opt("dst-limit", a.dst_limit)
        .bool("fragment", a.fragment)
        .opt("hotspot", a.hotspot)
        .opt("icmp-options", a.icmp_options)
        .opt("ingress-priority", a.ingress_priority)
        .opt("ipv4-options", a.ipv4_options)
        .opt("nth", a.nth)
        .opt("packet-mark", a.packet_mark)
        .opt("per-connection-classifier", a.per_connection_classifier)
        .opt("priority", a.priority)
        .opt("psd", a.psd)
        .opt("random", a.random)
        .opt("time", a.time)
        .opt("ttl", a.ttl)
        .opt("limit", a.limit)
        .opt("jump-target", a.jump_target)
        .opt("address-list", a.address_list)
        .opt("address-list-timeout", a.address_list_timeout)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .flag("log", a.log)
        .opt("log-prefix", a.log_prefix);

      const result = await executeRuleCreate(
        "/ip firewall raw",
        cmd,
        ctx,
        a.place_before,
        a.preview,
      );
      const trimmed = result.trim();
      if (looksLikeError(trimmed)) {
        return `Failed to create IPv4 firewall raw rule: ${trimmed}`;
      }
      if (a.preview) return result;
      return readCreatedRule(
        "/ip firewall raw",
        trimmed,
        "IPv4 firewall raw rule",
        ctx,
        a.place_before,
      );
    },
  }),

  defineTool({
    name: "list_raw_rules",
    title: "List IPv4 Firewall Raw Rules",
    annotations: READ,
    description:
      "List IPv4 `/ip firewall raw` rules in evaluation order. Inspect prerouting drops or notrack " +
      "rules before connection tracking and NAT. Supports optional `chain_filter`, `action_filter`, " +
      "`comment_filter`, `disabled_only`, and `show_ids`. For IPv6 use list_ipv6_raw_rules. " +
      "Use get_firewall_rule_counters for stable IDs and byte/packet counters.",
    inputSchema: {
      chain_filter: z
        .string()
        .optional()
        .describe("Exact chain, e.g. prerouting or a custom chain"),
      action_filter: z.string().optional().describe("Exact action, e.g. drop or notrack"),
      comment_filter: z.string().optional().describe("Partial comment match (regex/substring)"),
      disabled_only: z.boolean().default(false),
      show_ids: z
        .boolean()
        .default(false)
        .describe("Include stable RouterOS `.id` values (`show-ids`) for update/move/place-before"),
    },
    async handler(a, ctx) {
      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoteValue(a.chain_filter)}`);
      if (a.action_filter) filters.push(`action=${quoteValue(a.action_filter)}`);
      if (a.comment_filter) filters.push(`comment~${quoted(a.comment_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");

      const showIds = a.show_ids ? " show-ids" : "";
      const result = await executeMikrotikCommand(
        `/ip firewall raw print terse${showIds}${whereClause(filters)}`,
        ctx,
      );
      if (hasConsoleError(result)) return { isError: true, text: result };
      return isEmpty(result) ? "No matching IPv4 firewall raw rules." : result;
    },
  }),

  defineTool({
    name: "get_raw_rule",
    title: "Get IPv4 Firewall Raw Rule Details",
    annotations: READ,
    description:
      "Retrieves full detail for a single IPv4 firewall raw rule (`/ip firewall raw print detail where .id=`). " +
      "For IPv6 use get_ipv6_raw_rule.",
    inputSchema: {
      rule_id: z.string().describe('Rule ID from list output e.g. "*1" or "0"'),
    },
    async handler(a, ctx) {
      ctx.info(`Getting IPv4 firewall raw rule details: rule_id=${a.rule_id}`);
      const id = await resolveRuleId(a.rule_id, ctx);
      if (!id) return `IPv4 raw rule '${a.rule_id}' not found.`;
      const result = await executeMikrotikCommand(
        `/ip firewall raw print detail where .id=${id}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPv4 raw rule '${a.rule_id}' not found.`
        : `IPV4 RAW RULE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_raw_rule",
    title: "Update IPv4 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 firewall raw rule (`/ip firewall raw set`). " +
      "Pass `unset` to clear properties. For IPv6 use update_ipv6_raw_rule.",
    inputSchema: {
      in_bridge_port: z.string().trim().min(1).optional(),
      in_bridge_port_list: z.string().trim().min(1).optional(),
      out_bridge_port: z.string().trim().min(1).optional(),
      out_bridge_port_list: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      tls_host: z.string().trim().min(1).optional(),
      content: z.string().trim().min(1).optional(),
      dst_limit: z.string().trim().min(1).optional(),
      fragment: z.boolean().optional(),
      hotspot: z.string().trim().min(1).optional(),
      icmp_options: z.string().trim().min(1).optional(),
      ingress_priority: clearableDscpMatch.optional(),
      ipv4_options: z.string().trim().min(1).optional(),
      nth: z.string().trim().min(1).optional(),
      packet_mark: z.string().trim().min(1).optional(),
      per_connection_classifier: z.string().trim().min(1).optional(),
      priority: z.string().trim().min(1).optional(),
      psd: z.string().trim().min(1).optional(),
      random: z.string().trim().min(1).optional(),
      time: z.string().trim().min(1).optional(),
      ttl: z.string().trim().min(1).optional(),

      rule_id: z.string().describe('Rule ID from list_raw_rules e.g. "*1"'),
      unset: unsetProperties,
      chain: z.string().optional(),
      action: RawAction.optional(),
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      port: z.string().optional(),
      protocol: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_address_list: z.string().optional(),
      dst_address_list: z.string().optional(),
      src_address_type: z.string().optional(),
      dst_address_type: z.string().optional(),
      src_mac_address: z.string().optional(),
      tcp_flags: z.string().optional(),
      tcp_mss: z.string().optional(),
      packet_size: z.string().optional(),
      dscp: clearableDscpMatch.optional(),
      ipsec_policy: z.string().optional(),
      limit: z.string().optional(),
      jump_target: z.string().optional().describe("Target chain when action=jump"),
      address_list: z
        .string()
        .optional()
        .describe("Address list name for add-src-to-address-list / add-dst-to-address-list"),
      address_list_timeout: z
        .string()
        .optional()
        .describe("Timeout for entries added to address_list (e.g. '1d', '00:10:00')"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      log: z.boolean().optional(),
      log_prefix: z.string().optional(),
    },
    async handler(a, ctx) {
      return updateRawRule(a, ctx);
    },
  }),

  defineTool({
    name: "remove_raw_rule",
    title: "Remove IPv4 Firewall Raw Rule",
    annotations: DESTRUCTIVE,
    description:
      "Deletes an IPv4 firewall raw rule (`/ip firewall raw remove`). For IPv6 use remove_ipv6_raw_rule.",
    inputSchema: {
      rule_id: z.string().describe('Rule ID from list_raw_rules e.g. "*1"'),
    },
    async handler(a, ctx) {
      ctx.info(`Removing IPv4 firewall raw rule: rule_id=${a.rule_id}`);
      const id = await resolveRuleId(a.rule_id, ctx);
      if (!id) return `IPv4 raw rule '${a.rule_id}' not found.`;
      const result = await executeMikrotikCommand(`/ip firewall raw remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove IPv4 firewall raw rule: ${result}`;
      return `IPv4 firewall raw rule '${a.rule_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "move_raw_rule",
    title: "Move IPv4 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Reorders an IPv4 firewall raw rule (`/ip firewall raw move`). " +
      "Moves `rule_id` before `destination` (both resolved to stable `.id` values).",
    inputSchema: {
      rule_id: z.string().describe("Rule ID to move"),
      destination: z.string().describe("Target rule ID to place this rule before"),
    },
    async handler(a, ctx) {
      ctx.info(`Moving IPv4 firewall raw rule ${a.rule_id} before ${a.destination}`);
      const src = await resolveRuleId(a.rule_id, ctx);
      if (!src) return `IPv4 raw rule '${a.rule_id}' not found.`;
      const dst = await resolveRuleId(a.destination, ctx);
      if (!dst) return `Destination IPv4 raw rule '${a.destination}' not found.`;
      const result = await executeMikrotikCommand(`/ip firewall raw move ${src} ${dst}`, ctx);
      if (looksLikeError(result)) return `Failed to move IPv4 firewall raw rule: ${result}`;
      return `IPv4 firewall raw rule '${a.rule_id}' moved before '${a.destination}'.`;
    },
  }),

  defineTool({
    name: "enable_raw_rule",
    title: "Enable IPv4 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled IPv4 firewall raw rule (`/ip firewall raw set ... disabled=no`).",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateRawRule({ rule_id: a.rule_id, disabled: false }, ctx);
    },
  }),

  defineTool({
    name: "disable_raw_rule",
    title: "Disable IPv4 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description: "Disables an IPv4 firewall raw rule (`/ip firewall raw set ... disabled=yes`).",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateRawRule({ rule_id: a.rule_id, disabled: true }, ctx);
    },
  }),
];
