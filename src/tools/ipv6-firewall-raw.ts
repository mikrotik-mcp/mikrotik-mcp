/** IPv6 firewall raw rules — `/ipv6 firewall raw`. */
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
  Cmd,
  unsetFragments,
  quoted,
} from "../core/routeros";
import type { ToolContext } from "../core/context";
import { moveRuleToPosition, ruleResolver } from "./_resolve-rule-id";
import { rulePreview, executeRuleCreate, readCreatedRule } from "./_create-rule";

const RawAction = z.enum([
  "add-src-to-address-list",
  "add-dst-to-address-list",
  "accept",
  "drop",
  "notrack",
  "jump",
  "log",
  "passthrough",
  "return",
]);

const resolveRuleId = ruleResolver("/ipv6 firewall raw");

async function updateRawRule(
  a: {
    rule_id: string;
    unset?: string[];
    chain?: string;
    action?: string;
    jump_target?: string;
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
    hop_limit?: string;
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
    headers?: string;
    content?: string;
    dst_limit?: string;
    icmp_options?: string;
    ingress_priority?: string | number;
    nth?: string;
    packet_mark?: string;
    per_connection_classifier?: string;
    priority?: string;
    random?: string;
    time?: string;
    address_list?: string;
    address_list_timeout?: string;
    limit?: string;
    comment?: string;
    disabled?: boolean;
    log?: boolean;
    log_prefix?: string;
  },
  ctx: ToolContext,
): Promise<string> {
  ctx.info(`Updating IPv6 firewall raw rule: rule_id=${a.rule_id}`);

  const updates: string[] = unsetFragments(a.unset);
  const put = (key: string, val: string | number | undefined): void => {
    if (val === undefined) return;
    updates.push(val === "" ? `!${key}` : `${key}=${quoteValue(val)}`);
  };

  if (a.chain) updates.push(`chain=${quoteValue(a.chain)}`);
  if (a.action) updates.push(`action=${quoteValue(a.action)}`);
  if (a.jump_target && a.action && a.action !== "jump") return "Error: jump_target requires jump.";
  if (a.jump_target && a.unset?.some((k) => k.replaceAll("_", "-") === "jump-target"))
    return "Error: Conflicting jump_target.";
  put("jump-target", a.jump_target);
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
  put("hop-limit", a.hop_limit);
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
  put("headers", a.headers);
  put("content", a.content);
  put("dst-limit", a.dst_limit);
  put("icmp-options", a.icmp_options);
  put("ingress-priority", a.ingress_priority);
  put("nth", a.nth);
  put("packet-mark", a.packet_mark);
  put("per-connection-classifier", a.per_connection_classifier);
  put("priority", a.priority);
  put("random", a.random);
  put("time", a.time);
  put("address-list", a.address_list);
  put("address-list-timeout", a.address_list_timeout);
  put("limit", a.limit);
  if (a.comment !== undefined) updates.push(`comment=${quoteValue(a.comment)}`);
  if (a.disabled !== undefined) updates.push(`disabled=${a.disabled ? "yes" : "no"}`);
  if (updates.length === 0 && a.log === undefined && a.log_prefix === undefined)
    return "No updates specified.";

  const id = await resolveRuleId(a.rule_id, ctx);
  if (!id) return `IPv6 raw rule '${a.rule_id}' not found.`;

  const clearsTarget = a.unset?.some((k) => k.replaceAll("_", "-") === "jump-target");
  if ((a.action === "jump" && !a.jump_target) || (!a.action && (a.jump_target || clearsTarget))) {
    const current = await executeMikrotikCommand(
      new Cmd("/ipv6 firewall raw print terse proplist=action,jump-target where")
        .set(".id", id)
        .build(),
      ctx,
    );
    if (!current.trim() || looksLikeError(current))
      return "Error: Could not verify the current jump rule.";
    if (a.action === "jump" && (clearsTarget || !/jump-target=[^;\s]+/.test(current)))
      return "Error: Supply jump_target for jump.";
    if (!a.action && (/\baction=jump\b/.test(current) ? clearsTarget : a.jump_target))
      return "Error: Incompatible jump_target change.";
  }
  const cmd = new Cmd("/ipv6 firewall raw set")
    .raw(id)
    .raw(updates.join(" "))
    .bool("log", a.log)
    .opt("log-prefix", a.log_prefix)
    .build();
  const result = await executeMikrotikCommand(cmd, ctx);
  if (looksLikeError(result)) return `Failed to update IPv6 firewall raw rule: ${result}`;

  const details = await executeMikrotikCommand(
    `/ipv6 firewall raw print detail where .id=${id}`,
    ctx,
  );
  return `IPv6 firewall raw rule updated successfully:\n\n${details}`;
}

export const ipv6FirewallRawTools: ToolModule = [
  defineTool({
    name: "create_ipv6_raw_rule",
    title: "Create IPv6 Firewall Raw Rule",
    annotations: WRITE,
    description:
      "Creates an IPv6 raw rule (`/ipv6 firewall raw`) — the pre-connection-tracking table " +
      "for IPv6 traffic. Use to cheaply drop packets before the state machine runs (action=drop) " +
      "or to exempt traffic from connection tracking (action=notrack). " +
      "Use prerouting, output or a custom chain. Provide jump_target for jump. " +
      "For IPv6 accept/drop based on state use create_ipv6_filter_rule; " +
      "for IPv6 packet marking use create_ipv6_mangle_rule; for IPv6 address translation use create_ipv6_nat_rule. " +
      "place_before accepts a rule number or ID (*N) to control insertion point. " +
      "Returns the created rule's details including its .id.",
    inputSchema: {
      in_bridge_port: z.string().trim().min(1).optional(),
      in_bridge_port_list: z.string().trim().min(1).optional(),
      out_bridge_port: z.string().trim().min(1).optional(),
      out_bridge_port_list: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      tls_host: z.string().trim().min(1).optional(),
      headers: z.string().trim().min(1).optional(),
      content: z.string().trim().min(1).optional(),
      dst_limit: z.string().trim().min(1).optional(),
      icmp_options: z.string().trim().min(1).optional(),
      ingress_priority: dscpMatch.optional(),
      nth: z.string().trim().min(1).optional(),
      packet_mark: z.string().trim().min(1).optional(),
      per_connection_classifier: z.string().trim().min(1).optional(),
      priority: z.string().trim().min(1).optional(),
      random: z.string().trim().min(1).optional(),
      time: z.string().trim().min(1).optional(),
      address_list: z.string().trim().min(1).optional(),
      address_list_timeout: z.string().trim().min(1).optional(),

      jump_target: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Destination chain, required with action=jump"),

      chain: z.string().trim().min(1).max(64),
      action: RawAction,
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      port: z.string().optional().describe("Match src or dst port (any direction)"),
      protocol: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional().describe("Match inbound interface list name"),
      out_interface_list: z.string().optional().describe("Match outbound interface list name"),
      src_address_list: z.string().optional(),
      dst_address_list: z.string().optional(),
      src_address_type: z
        .string()
        .optional()
        .describe('Source address type e.g. "unicast", "local", "multicast"'),
      dst_address_type: z
        .string()
        .optional()
        .describe('Destination address type e.g. "unicast", "local", "multicast"'),
      src_mac_address: z.string().optional().describe("Match source MAC address"),
      hop_limit: z.string().optional().describe('Hop-limit expression e.g. "equal:1" or "less:64"'),
      tcp_flags: z.string().optional().describe('TCP flag expression e.g. "syn,!ack"'),
      tcp_mss: z.string().optional().describe('TCP MSS value or range e.g. "1400-1500"'),
      packet_size: z.string().optional().describe('Packet size or range in bytes e.g. "0-500"'),
      dscp: dscpMatch.optional().describe("DSCP value 0-63"),
      ipsec_policy: z
        .string()
        .optional()
        .describe('IPsec policy match e.g. "in,ipsec" or "out,none"'),
      limit: z.string().optional().describe('Rate/burst string e.g. "10,5:packet"'),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      log: z.boolean().default(false),
      log_prefix: z.string().optional(),
      preview: rulePreview,
      place_before: z.string().optional().describe("Rule number or ID (*N) to insert before"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating IPv6 firewall raw rule: chain=${a.chain}, action=${a.action}`);

      if ((a.action === "jump") !== (a.jump_target !== undefined))
        return "Error: Supply jump_target exactly for action=jump.";
      if (
        ["add-src-to-address-list", "add-dst-to-address-list"].includes(a.action) &&
        !a.address_list
      )
        return "Error: Provide address_list.";
      const cmd = new Cmd("/ipv6 firewall raw add")
        .set("chain", a.chain)
        .set("action", a.action)
        .opt("jump-target", a.jump_target)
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
        .opt("hop-limit", a.hop_limit)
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
        .opt("headers", a.headers)
        .opt("content", a.content)
        .opt("dst-limit", a.dst_limit)
        .opt("icmp-options", a.icmp_options)
        .opt("ingress-priority", a.ingress_priority)
        .opt("nth", a.nth)
        .opt("packet-mark", a.packet_mark)
        .opt("per-connection-classifier", a.per_connection_classifier)
        .opt("priority", a.priority)
        .opt("random", a.random)
        .opt("time", a.time)
        .opt("address-list", a.address_list)
        .opt("address-list-timeout", a.address_list_timeout)
        .opt("limit", a.limit)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .flag("log", a.log)
        .opt("log-prefix", a.log_prefix);

      const result = await executeRuleCreate(
        "/ipv6 firewall raw",
        cmd,
        ctx,
        a.place_before,
        a.preview,
      );

      const trimmed = result.trim();

      if (looksLikeError(trimmed)) {
        return `Failed to create IPv6 firewall raw rule: ${trimmed}`;
      }

      if (a.preview) return result;
      return readCreatedRule(
        "/ipv6 firewall raw",
        trimmed,
        "IPv6 firewall raw rule",
        ctx,
        a.place_before,
      );
    },
  }),

  defineTool({
    name: "list_ipv6_raw_rules",
    title: "List IPv6 Firewall Raw Rules",
    annotations: READ,
    description:
      "Lists IPv6 raw rules (`/ipv6 firewall raw`) — the pre-connection-tracking table for IPv6 traffic. " +
      "Use to audit which rules bypass or cheaply drop traffic before connection tracking runs. " +
      "For IPv6 filter use list_ipv6_filter_rules; " +
      "for IPv6 mangle use list_ipv6_mangle_rules; for IPv6 NAT use list_ipv6_nat_rules. " +
      "Supports optional filters: chain_filter, action_filter, src/dst address substring match, " +
      "and disabled_only/invalid_only/dynamic_only flags. " +
      "Returns all matching rules; .id values are used by get_ipv6_raw_rule, update_ipv6_raw_rule, " +
      "remove_ipv6_raw_rule, and move_ipv6_raw_rule.",
    inputSchema: {
      chain_filter: z.string().optional(),
      action_filter: z.string().optional(),
      src_address_filter: z.string().optional(),
      dst_address_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
      dynamic_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPv6 firewall raw rules");

      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoteValue(a.chain_filter)}`);
      if (a.action_filter) filters.push(`action=${quoteValue(a.action_filter)}`);
      if (a.src_address_filter) filters.push(`src-address~${quoted(a.src_address_filter)}`);
      if (a.dst_address_filter) filters.push(`dst-address~${quoted(a.dst_address_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");
      if (a.dynamic_only) filters.push("dynamic=yes");

      const result = await executeMikrotikCommand(
        `/ipv6 firewall raw print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No IPv6 firewall raw rules found matching the criteria."
        : `IPV6 FIREWALL RAW RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ipv6_raw_rule",
    title: "Get IPv6 Firewall Raw Rule",
    annotations: READ,
    description:
      "Fetches full detail of a single IPv6 raw rule (`/ipv6 firewall raw print detail`) by its .id. " +
      "Use to inspect the exact match criteria, action, and flags of one specific rule. " +
      "For the full list use list_ipv6_raw_rules. " +
      "rule_id takes the .id value (e.g. '*1' or '0') from list_ipv6_raw_rules output. " +
      "Returns the complete detail block for that rule, or a not-found message if the ID is absent.",
    inputSchema: {
      rule_id: z.string().describe('Rule ID from list output e.g. "*1" or "0"'),
    },
    async handler(a, ctx) {
      ctx.info(`Getting IPv6 firewall raw rule details: rule_id=${a.rule_id}`);

      const id = await resolveRuleId(a.rule_id, ctx);
      if (!id) return `IPv6 firewall raw rule with ID '${a.rule_id}' not found.`;

      const result = await executeMikrotikCommand(
        `/ipv6 firewall raw print detail where .id=${id}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPv6 firewall raw rule with ID '${a.rule_id}' not found.`
        : `IPV6 FIREWALL RAW RULE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ipv6_raw_rule",
    title: "Update IPv6 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies fields of an existing IPv6 raw rule (`/ipv6 firewall raw set`) without deleting and " +
      "recreating it. Use to change chain, action, match criteria (src/dst address, port, protocol, " +
      "interface, address list), comment, log settings, or enabled state. " +
      "To reorder a rule use move_ipv6_raw_rule; to toggle only " +
      "the enabled state use enable_ipv6_raw_rule or disable_ipv6_raw_rule. " +
      'rule_id takes the .id from list_ipv6_raw_rules. Pass "" for any optional string field to clear it. ' +
      "Returns the updated rule's full details.",
    inputSchema: {
      in_bridge_port: z.string().trim().min(1).optional(),
      in_bridge_port_list: z.string().trim().min(1).optional(),
      out_bridge_port: z.string().trim().min(1).optional(),
      out_bridge_port_list: z.string().trim().min(1).optional(),
      tos: z.string().trim().min(1).optional(),
      tls_host: z.string().trim().min(1).optional(),
      headers: z.string().trim().min(1).optional(),
      content: z.string().trim().min(1).optional(),
      dst_limit: z.string().trim().min(1).optional(),
      icmp_options: z.string().trim().min(1).optional(),
      ingress_priority: clearableDscpMatch.optional(),
      nth: z.string().trim().min(1).optional(),
      packet_mark: z.string().trim().min(1).optional(),
      per_connection_classifier: z.string().trim().min(1).optional(),
      priority: z.string().trim().min(1).optional(),
      random: z.string().trim().min(1).optional(),
      time: z.string().trim().min(1).optional(),
      address_list: z.string().trim().min(1).optional(),
      address_list_timeout: z.string().trim().min(1).optional(),

      jump_target: z.string().trim().min(1).optional().describe("Destination chain for jump"),

      unset: unsetProperties,
      rule_id: z.string(),
      chain: z.string().trim().min(1).max(64).optional(),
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
      hop_limit: z.string().optional(),
      tcp_flags: z.string().optional(),
      tcp_mss: z.string().optional(),
      packet_size: z.string().optional(),
      dscp: clearableDscpMatch.optional(),
      ipsec_policy: z.string().optional(),
      limit: z.string().optional(),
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
    name: "remove_ipv6_raw_rule",
    title: "Remove IPv6 Firewall Raw Rule",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv6 raw rule (`/ipv6 firewall raw remove`). " +
      "Use to discard a pre-connection-tracking rule that is no longer needed. " +
      "To temporarily suspend without deleting use disable_ipv6_raw_rule. " +
      "rule_id takes the .id from list_ipv6_raw_rules; the tool verifies existence (count-only check) " +
      "before attempting removal. Returns a success or not-found message.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IPv6 firewall raw rule: rule_id=${a.rule_id}`);

      const id = await resolveRuleId(a.rule_id, ctx);
      if (!id) return `IPv6 firewall raw rule with ID '${a.rule_id}' not found.`;

      const result = await executeMikrotikCommand(`/ipv6 firewall raw remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove IPv6 firewall raw rule: ${result}`;
      return `IPv6 firewall raw rule '${a.rule_id}' (${id}) removed successfully.`;
    },
  }),

  defineTool({
    name: "move_ipv6_raw_rule",
    title: "Move IPv6 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Reorders an IPv6 raw rule to a specific position (`/ipv6 firewall raw move`). " +
      "Use to change evaluation order — rules are matched top-to-bottom within a chain, so position matters. " +
      "To reorder IPv6 filter rules use move_ipv6_filter_rule. " +
      "rule_id takes the .id from list_ipv6_raw_rules; destination is the 0-based integer target position. " +
      "Returns a confirmation message with the new position.",
    inputSchema: {
      rule_id: z.string(),
      destination: z.number().int().min(0).describe("0-based target position index"),
    },
    async handler(a, ctx) {
      ctx.info(`Moving IPv6 firewall raw rule: rule_id=${a.rule_id} to position ${a.destination}`);

      const id = await resolveRuleId(a.rule_id, ctx);
      if (!id) return `IPv6 firewall raw rule with ID '${a.rule_id}' not found.`;

      const problem = await moveRuleToPosition("/ipv6 firewall raw", id, a.destination, ctx);
      if (problem) return problem;
      return `IPv6 firewall raw rule '${a.rule_id}' (${id}) moved to position ${a.destination}.`;
    },
  }),

  defineTool({
    name: "enable_ipv6_raw_rule",
    title: "Enable IPv6 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled IPv6 raw rule (`/ipv6 firewall raw set disabled=no`). " +
      "Use to activate a rule that was previously suspended without recreating it. " +
      "To disable use disable_ipv6_raw_rule; for full field edits use update_ipv6_raw_rule. " +
      "rule_id takes the .id from list_ipv6_raw_rules. Returns the updated rule's full details.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateRawRule({ rule_id: a.rule_id, disabled: false }, ctx);
    },
  }),

  defineTool({
    name: "disable_ipv6_raw_rule",
    title: "Disable IPv6 Firewall Raw Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables an active IPv6 raw rule (`/ipv6 firewall raw set disabled=yes`). " +
      "Use to temporarily suspend a rule without deleting it — disabled rules are skipped during chain evaluation. " +
      "To re-enable use enable_ipv6_raw_rule; for full field edits use update_ipv6_raw_rule. " +
      "rule_id takes the .id from list_ipv6_raw_rules. Returns the updated rule's full details.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateRawRule({ rule_id: a.rule_id, disabled: true }, ctx);
    },
  }),
];
