/** Bridge L2 Filter, NAT, and Multicast Database — `/interface bridge filter|nat|mdb`. */
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  Cmd,
  isEmpty,
  looksLikeError,
  parseItemId,
  quoteValue,
  quoted,
  whereClause,
} from "../core/routeros";
import { unsetProperties, vlanId } from "../core/schema";
import { ruleResolver } from "./_resolve-rule-id";

const resolveFilterId = ruleResolver("/interface bridge filter");
const resolveNatId = ruleResolver("/interface bridge nat");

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
      action: z
        .string()
        .describe(
          "Action: 'accept', 'drop', 'jump', 'log', 'mark-packet', 'passthrough', 'return'",
        ),
      in_bridge: z.string().optional(),
      out_bridge: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_mac_address: z.string().optional(),
      dst_mac_address: z.string().optional(),
      mac_protocol: z.string().optional().describe("e.g. 'ip', 'ipv6', 'arp', 'vlan', '802.2'"),
      ip_protocol: z.string().optional(),
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      vlan_id: vlanId("IEEE 802.1Q VLAN ID (1–4094)").optional(),
      packet_mark: z.string().optional(),
      new_packet_mark: z.string().optional(),
      jump_target: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
      log: z.boolean().default(false),
      log_prefix: z.string().optional(),
      place_before: z.string().optional().describe("Rule ID (*N) or position to insert before"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating bridge filter rule: chain=${a.chain}, action=${a.action}`);
      const cmd = new Cmd("/interface bridge filter add")
        .set("chain", a.chain)
        .set("action", a.action)
        .opt("in-bridge", a.in_bridge)
        .opt("out-bridge", a.out_bridge)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-mac-address", a.src_mac_address)
        .opt("dst-mac-address", a.dst_mac_address)
        .opt("mac-protocol", a.mac_protocol)
        .opt("ip-protocol", a.ip_protocol)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-port", a.src_port)
        .opt("dst-port", a.dst_port)
        .opt("vlan-id", a.vlan_id)
        .opt("packet-mark", a.packet_mark)
        .opt("new-packet-mark", a.new_packet_mark)
        .opt("jump-target", a.jump_target)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .flag("log", a.log)
        .opt("log-prefix", a.log ? a.log_prefix : undefined)
        .opt("place-before", a.place_before)
        .build();
      const result = await executeMikrotikCommand(`:put [${cmd}]`, ctx);
      if (looksLikeError(result)) return `Failed to create bridge filter rule: ${result}`;
      const newId = parseItemId(result.trim());
      if (newId) {
        const detail = await executeMikrotikCommand(
          `/interface bridge filter print detail where .id=${newId}`,
          ctx,
        );
        return `Bridge filter rule created successfully (ID: ${newId}):\n\n${detail}`;
      }
      const list = await executeMikrotikCommand(
        "/interface bridge filter print detail show-ids",
        ctx,
      );
      return `Bridge filter rule created successfully:\n\n${list}`;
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
      action: z.string().optional(),
      in_bridge: z.string().optional(),
      out_bridge: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_mac_address: z.string().optional(),
      dst_mac_address: z.string().optional(),
      mac_protocol: z.string().optional(),
      ip_protocol: z.string().optional(),
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      vlan_id: vlanId("IEEE 802.1Q VLAN ID (1–4094)").optional(),
      packet_mark: z.string().optional(),
      new_packet_mark: z.string().optional(),
      jump_target: z.string().optional(),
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
      const cmd = new Cmd(base)
        .opt("chain", a.chain)
        .opt("action", a.action)
        .opt("in-bridge", a.in_bridge)
        .opt("out-bridge", a.out_bridge)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-mac-address", a.src_mac_address)
        .opt("dst-mac-address", a.dst_mac_address)
        .opt("mac-protocol", a.mac_protocol)
        .opt("ip-protocol", a.ip_protocol)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-port", a.src_port)
        .opt("dst-port", a.dst_port)
        .opt("vlan-id", a.vlan_id)
        .opt("packet-mark", a.packet_mark)
        .opt("new-packet-mark", a.new_packet_mark)
        .opt("jump-target", a.jump_target)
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
      action: z
        .string()
        .describe(
          "Action: 'src-nat', 'dst-nat', 'redirect', 'accept', 'drop', 'arp-reply', 'mark-packet'",
        ),
      in_bridge: z.string().optional(),
      out_bridge: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_mac_address: z.string().optional(),
      dst_mac_address: z.string().optional(),
      mac_protocol: z.string().optional(),
      to_src_mac_address: z.string().optional(),
      to_dst_mac_address: z.string().optional(),
      to_arp_reply_mac_address: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Creating bridge NAT rule: chain=${a.chain}, action=${a.action}`);
      const cmd = new Cmd("/interface bridge nat add")
        .set("chain", a.chain)
        .set("action", a.action)
        .opt("in-bridge", a.in_bridge)
        .opt("out-bridge", a.out_bridge)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-mac-address", a.src_mac_address)
        .opt("dst-mac-address", a.dst_mac_address)
        .opt("mac-protocol", a.mac_protocol)
        .opt("to-src-mac-address", a.to_src_mac_address)
        .opt("to-dst-mac-address", a.to_dst_mac_address)
        .opt("to-arp-reply-mac-address", a.to_arp_reply_mac_address)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(`:put [${cmd}]`, ctx);
      if (looksLikeError(result)) return `Failed to create bridge NAT rule: ${result}`;
      const newId = parseItemId(result.trim());
      if (newId) {
        const detail = await executeMikrotikCommand(
          `/interface bridge nat print detail where .id=${newId}`,
          ctx,
        );
        return `Bridge NAT rule created successfully (ID: ${newId}):\n\n${detail}`;
      }
      const list = await executeMikrotikCommand("/interface bridge nat print detail show-ids", ctx);
      return `Bridge NAT rule created successfully:\n\n${list}`;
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
      action: z.string().optional(),
      in_bridge: z.string().optional(),
      out_bridge: z.string().optional(),
      in_interface: z.string().optional(),
      out_interface: z.string().optional(),
      in_interface_list: z.string().optional(),
      out_interface_list: z.string().optional(),
      src_mac_address: z.string().optional(),
      dst_mac_address: z.string().optional(),
      mac_protocol: z.string().optional(),
      to_src_mac_address: z.string().optional(),
      to_dst_mac_address: z.string().optional(),
      to_arp_reply_mac_address: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating bridge NAT rule: rule_id=${a.rule_id}`);
      const id = await resolveNatId(a.rule_id, ctx);
      if (!id) return `Bridge NAT rule '${a.rule_id}' not found.`;
      const base = `/interface bridge nat set ${id}`;
      const cmd = new Cmd(base)
        .opt("chain", a.chain)
        .opt("action", a.action)
        .opt("in-bridge", a.in_bridge)
        .opt("out-bridge", a.out_bridge)
        .opt("in-interface", a.in_interface)
        .opt("out-interface", a.out_interface)
        .opt("in-interface-list", a.in_interface_list)
        .opt("out-interface-list", a.out_interface_list)
        .opt("src-mac-address", a.src_mac_address)
        .opt("dst-mac-address", a.dst_mac_address)
        .opt("mac-protocol", a.mac_protocol)
        .opt("to-src-mac-address", a.to_src_mac_address)
        .opt("to-dst-mac-address", a.to_dst_mac_address)
        .opt("to-arp-reply-mac-address", a.to_arp_reply_mac_address)
        .opt("comment", a.comment)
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
