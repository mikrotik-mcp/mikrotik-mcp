import { rulePreview, executeRuleCreate, readCreatedRule } from "./_create-rule";
/** Bridge L2 Filter, NAT, and Multicast Database — `/interface bridge filter|nat|mdb`. */
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { cliOptions } from "./_cli-options";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoteValue, quoted, whereClause } from "../core/routeros";
import { unsetProperties, vlanId } from "../core/schema";
import { ruleResolver } from "./_resolve-rule-id";

const resolveFilterId = ruleResolver("/interface bridge filter");
const resolveNatId = ruleResolver("/interface bridge nat");

// Bridge filter and NAT share the same L2/L3 matchers. A leading ! negates a match.
const match = z.string().trim().min(1);
const stpRange = z.union([
  z.number().int().min(0).max(65535),
  z
    .string()
    .regex(/^!?\d{1,5}(?:-\d{1,5})?$/)
    .refine((value) => {
      const [start, end = start] = value.replace(/^!/, "").split("-").map(Number);
      return start! <= end! && end! <= 65535;
    }),
]);
const bridgeMatches = cliOptions({
  "in-bridge": match,
  "out-bridge": match,
  "in-interface": match,
  "out-interface": match,
  "in-interface-list": match,
  "out-interface-list": match,
  "in-bridge-list": match,
  "out-bridge-list": match,
  "src-mac-address": match,
  "dst-mac-address": match,
  "mac-protocol": match.describe("For example ip, ipv6, arp, vlan or 802.2"),
  "ip-protocol": match,
  "src-address": match,
  "dst-address": match,
  "src-address6": match,
  "dst-address6": match,
  "src-port": match,
  "dst-port": match,
  "vlan-id": vlanId("IEEE 802.1Q VLAN ID (1–4094)"),
  "vlan-priority": z.union([z.number().int().min(0).max(7), z.string().regex(/^!?[0-7]$/)]),
  "vlan-encap": match,
  "packet-mark": match,
  "new-packet-mark": match,
  "jump-target": match,
  "new-priority": z.union([z.number().int().min(0).max(7), z.literal("from-ingress")]),
  "ingress-priority": z.union([
    z.number().int().min(0).max(63),
    z.string().regex(/^!?(?:[0-9]|[1-5][0-9]|6[0-3])$/),
  ]),
  "packet-type": z.string().regex(/^!?(?:host|broadcast|multicast|other-host)$/),
  limit: match,
  passthrough: z.boolean(),
  "802.3-sap": z.union([z.number().int().min(0).max(255), match]),
  "802.3-type": z.union([z.number().int().min(0).max(65535), match]),
  "arp-opcode": match,
  "arp-hardware-type": z.union([z.number().int().min(0).max(65535), match]),
  "arp-packet-type": z.union([z.number().int().min(0).max(65535), match]),
  "arp-src-address": match,
  "arp-dst-address": match,
  "arp-src-mac-address": match,
  "arp-dst-mac-address": match,
  "arp-gratuitous": z.boolean(),
  "stp-type": match,
  "stp-flags": match,
  "stp-root-priority": stpRange,
  "stp-root-address": match,
  "stp-root-cost": stpRange,
  "stp-sender-priority": stpRange,
  "stp-sender-address": match,
  "stp-port": stpRange,
  "stp-msg-age": stpRange,
  "stp-max-age": stpRange,
  "stp-hello-time": stpRange,
  "stp-forward-delay": stpRange,
  "tls-host": match,
});

const BridgeFilterAction = z.enum([
  "accept",
  "drop",
  "jump",
  "log",
  "mark-packet",
  "passthrough",
  "return",
  "set-priority",
]);

const BridgeNatAction = z.enum([
  "accept",
  "arp-reply",
  "drop",
  "dst-nat",
  "jump",
  "log",
  "mark-packet",
  "passthrough",
  "redirect",
  "return",
  "set-priority",
  "src-nat",
]);

export const bridgeFirewallTools: ToolModule = [
  // ── Bridge Filter — `/interface bridge filter` ───────────────────────────
  defineTool({
    name: "create_bridge_filter_rule",
    title: "Create Bridge L2 Filter Rule",
    annotations: WRITE,
    description:
      "Creates a Layer-2 bridge firewall filter rule (`/interface bridge filter add`) — filter " +
      "Ethernet frames by MAC address, MAC protocol, VLAN ID, in/out bridge or port, or IP protocol.",
    inputSchema: {
      chain: z.enum(["input", "forward", "output"]).or(z.string()).describe("Bridge filter chain"),
      action: BridgeFilterAction,
      ...bridgeMatches.schema,
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      log: z.boolean().default(false),
      log_prefix: z.string().optional(),
      preview: rulePreview,
      place_before: z.string().optional().describe("Rule ID (*N) or position to insert before"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating bridge filter rule: chain=${a.chain}, action=${a.action}`);
      const cmd = new Cmd("/interface bridge filter add")
        .set("chain", a.chain)
        .set("action", a.action);
      bridgeMatches
        .append(cmd, a)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .flag("log", a.log)
        .opt("log-prefix", a.log ? a.log_prefix : undefined);
      const scope = "/interface bridge filter";
      const result = await executeRuleCreate(scope, cmd, ctx, a.place_before, a.preview);
      if (looksLikeError(result)) return `Failed to create bridge filter rule: ${result}`;
      if (a.preview) return result;
      return readCreatedRule(scope, result, "Bridge filter rule", ctx, a.place_before);
    },
  }),

  defineTool({
    name: "list_bridge_filter_rules",
    title: "List Bridge L2 Filter Rules",
    annotations: READ,
    description:
      "Lists Layer-2 bridge firewall filter rules (`/interface bridge filter print detail`). " +
      "Supports `chain_filter`, `action_filter`, `comment_filter`, and `show_ids`.",
    inputSchema: {
      chain_filter: z.string().optional(),
      action_filter: z.string().optional(),
      comment_filter: z.string().optional(),
      show_ids: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge filter rules");
      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoteValue(a.chain_filter)}`);
      if (a.action_filter) filters.push(`action=${quoteValue(a.action_filter)}`);
      if (a.comment_filter) filters.push(`comment~${quoted(a.comment_filter)}`);
      const showIds = a.show_ids ? " show-ids" : "";
      const cmd = `/interface bridge filter print detail${showIds}${whereClause(filters)}`;
      const result = await executeMikrotikCommand(
        showIds && (await isRouterOS6(ctx)) ? legacyPrint(cmd) : cmd,
        ctx,
      );
      return isEmpty(result)
        ? "No bridge filter rules found."
        : `BRIDGE FILTER RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_bridge_filter_rule",
    title: "Update Bridge L2 Filter Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing bridge filter rule (`/interface bridge filter set`). Supports `unset`.",
    inputSchema: {
      rule_id: z.string().describe("Rule ID from list_bridge_filter_rules, e.g. '*1'"),
      chain: z.string().optional(),
      action: BridgeFilterAction.optional(),
      ...bridgeMatches.schema,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      log: z.boolean().optional(),
      log_prefix: z.string().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating bridge filter rule: rule_id=${a.rule_id}`);
      const id = await resolveFilterId(a.rule_id, ctx);
      if (!id) return `Bridge filter rule '${a.rule_id}' not found.`;
      const base = `/interface bridge filter set ${id}`;
      const builder = new Cmd(base).opt("chain", a.chain).opt("action", a.action);
      const cmd = bridgeMatches
        .append(builder, a)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .bool("log", a.log)
        .opt("log-prefix", a.log_prefix)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update bridge filter rule: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface bridge filter print detail where .id=${id}`,
        ctx,
      );
      return `Bridge filter rule updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_bridge_filter_rule",
    title: "Remove Bridge L2 Filter Rule",
    annotations: DESTRUCTIVE,
    description: "Deletes a bridge filter rule (`/interface bridge filter remove`).",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing bridge filter rule: rule_id=${a.rule_id}`);
      const id = await resolveFilterId(a.rule_id, ctx);
      if (!id) return `Bridge filter rule '${a.rule_id}' not found.`;
      const result = await executeMikrotikCommand(`/interface bridge filter remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove bridge filter rule: ${result}`;
      return `Bridge filter rule '${a.rule_id}' removed successfully.`;
    },
  }),

  // ── Bridge NAT — `/interface bridge nat` ─────────────────────────────────
  defineTool({
    name: "create_bridge_nat_rule",
    title: "Create Bridge L2 NAT Rule",
    annotations: WRITE,
    description:
      "Creates a Layer-2 bridge NAT rule (`/interface bridge nat add`) — MAC src-nat/dst-nat, " +
      "ARP reply-only, redirect to bridge CPU, or mark-packet.",
    inputSchema: {
      chain: z.enum(["srcnat", "dstnat"]).or(z.string()),
      action: BridgeNatAction,
      ...bridgeMatches.schema,
      to_src_mac_address: z.string().optional(),
      to_dst_mac_address: z.string().optional(),
      to_arp_reply_mac_address: z.string().optional(),
      log: z.boolean().optional(),
      log_prefix: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      preview: rulePreview,
      place_before: z.string().optional().describe("Rule ID (*N) or position to insert before"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating bridge NAT rule: chain=${a.chain}, action=${a.action}`);
      const cmd = new Cmd("/interface bridge nat add")
        .set("chain", a.chain)
        .set("action", a.action);
      bridgeMatches
        .append(cmd, a)
        .opt("to-src-mac-address", a.to_src_mac_address)
        .opt("to-dst-mac-address", a.to_dst_mac_address)
        .opt("to-arp-reply-mac-address", a.to_arp_reply_mac_address)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .bool("log", a.log)
        .opt("log-prefix", a.log_prefix);
      const scope = "/interface bridge nat";
      const result = await executeRuleCreate(scope, cmd, ctx, a.place_before, a.preview);
      if (looksLikeError(result)) return `Failed to create bridge NAT rule: ${result}`;
      if (a.preview) return result;
      return readCreatedRule(scope, result, "Bridge NAT rule", ctx, a.place_before);
    },
  }),

  defineTool({
    name: "list_bridge_nat_rules",
    title: "List Bridge L2 NAT Rules",
    annotations: READ,
    description: "Lists Layer-2 bridge NAT rules (`/interface bridge nat print detail`).",
    inputSchema: {
      chain_filter: z.string().optional(),
      comment_filter: z.string().optional(),
      show_ids: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge NAT rules");
      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoteValue(a.chain_filter)}`);
      if (a.comment_filter) filters.push(`comment~${quoted(a.comment_filter)}`);
      const showIds = a.show_ids ? " show-ids" : "";
      const cmd = `/interface bridge nat print detail${showIds}${whereClause(filters)}`;
      const result = await executeMikrotikCommand(
        showIds && (await isRouterOS6(ctx)) ? legacyPrint(cmd) : cmd,
        ctx,
      );
      return isEmpty(result) ? "No bridge NAT rules found." : `BRIDGE NAT RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_bridge_nat_rule",
    title: "Update Bridge L2 NAT Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing bridge NAT rule (`/interface bridge nat set`). Supports `unset`.",
    inputSchema: {
      rule_id: z.string(),
      chain: z.string().optional(),
      action: BridgeNatAction.optional(),
      ...bridgeMatches.schema,
      to_src_mac_address: z.string().optional(),
      to_dst_mac_address: z.string().optional(),
      to_arp_reply_mac_address: z.string().optional(),
      log: z.boolean().optional(),
      log_prefix: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating bridge NAT rule: rule_id=${a.rule_id}`);
      const id = await resolveNatId(a.rule_id, ctx);
      if (!id) return `Bridge NAT rule '${a.rule_id}' not found.`;
      const base = `/interface bridge nat set ${id}`;
      const builder = new Cmd(base).opt("chain", a.chain).opt("action", a.action);
      const cmd = bridgeMatches
        .append(builder, a)
        .opt("to-src-mac-address", a.to_src_mac_address)
        .opt("to-dst-mac-address", a.to_dst_mac_address)
        .opt("to-arp-reply-mac-address", a.to_arp_reply_mac_address)
        .opt("comment", a.comment)
        .bool("log", a.log)
        .opt("log-prefix", a.log_prefix)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update bridge NAT rule: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface bridge nat print detail where .id=${id}`,
        ctx,
      );
      return `Bridge NAT rule updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_bridge_nat_rule",
    title: "Remove Bridge L2 NAT Rule",
    annotations: DESTRUCTIVE,
    description: "Deletes a bridge NAT rule (`/interface bridge nat remove`).",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing bridge NAT rule: rule_id=${a.rule_id}`);
      const id = await resolveNatId(a.rule_id, ctx);
      if (!id) return `Bridge NAT rule '${a.rule_id}' not found.`;
      const result = await executeMikrotikCommand(`/interface bridge nat remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove bridge NAT rule: ${result}`;
      return `Bridge NAT rule '${a.rule_id}' removed successfully.`;
    },
  }),

  // ── Bridge Multicast Database — `/interface bridge mdb` ──────────────────
  defineTool({
    name: "list_bridge_mdb",
    title: "List Bridge Multicast Database (IGMP/MLD Snooping)",
    annotations: READ,
    description:
      "Lists Layer-2 multicast group memberships learned or statically configured on bridges " +
      "(`/interface bridge mdb print detail`). Optional `bridge_filter` and `group_filter`.",
    inputSchema: {
      bridge_filter: z.string().optional(),
      group_filter: z.string().optional().describe("Partial multicast group IP/MAC match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge multicast database");
      const filters: string[] = [];
      if (a.bridge_filter) filters.push(`bridge=${quoted(a.bridge_filter)}`);
      if (a.group_filter) filters.push(`group~${quoted(a.group_filter)}`);
      const result = await executeMikrotikCommand(
        `/interface bridge mdb print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No bridge multicast database entries found."
        : `BRIDGE MULTICAST DATABASE:\n\n${result}`;
    },
  }),
];
