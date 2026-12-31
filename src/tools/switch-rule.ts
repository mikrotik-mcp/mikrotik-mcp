/** Switch chip ACL/redirect rules — `/interface ethernet switch rule`. */
import { stableId, moveBefore } from "./routeros-items";
import { hostVlan, switchMatches, switchDropVerified } from "./_switch-update";
import { rowOperation } from "./_row-operation";
import { switchPortNames, unsetProperties } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  extractCreatedId,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";
import type { ToolContext } from "../core/context";
import { addSelectors, executeRuleCreate, readCreatedRule } from "./_create-rule";

import { cliOptions } from "./_cli-options";
import { inspectArguments, switchTableChecks } from "./_checked-write";
import { ruleResolver, notFoundMessage } from "./_resolve-rule-id";
const scope = "/interface ethernet switch rule";
const resolveId = ruleResolver(scope);
const profileName = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}]+$/u);
const prestera = cliOptions({
  "new-qos-profile": profileName.describe("Prestera QoS profile assigned to matching traffic."),
  "keep-qos-fields": z
    .boolean()
    .describe("Retain original PCP and DSCP. Supply new_qos_profile in the same request."),
  "cpu-high-priority": z
    .boolean()
    .describe(
      "Use CPU queue 1. Enabling requires redirect_to_cpu or copy_to_cpu in the same request.",
    ),
  "new-vrf": profileName.describe(
    "Ingress VRF. On 98DX2xxx and 98DX3xxx, a non-main VRF redirects traffic to the CPU.",
  ),
});
const actions = {
  ...prestera.schema,
  confirm_vrf_change: z
    .boolean()
    .optional()
    .describe("Acknowledge hardware VRF support, the routing policy and possible CPU redirection."),
  confirm_drop: z
    .boolean()
    .optional()
    .describe("Set true with an empty new_dst_ports to drop matched traffic."),
};

async function checkActions(a: SwitchRuleArgs, op: "add" | "set", ctx: ToolContext) {
  if (a.confirm_drop && a.new_dst_ports !== "")
    return "Error: confirm_drop requires an empty new_dst_ports.";
  if (op === "add" && a.new_dst_ports === "" && !a.confirm_drop)
    return "Error: Empty new_dst_ports drops traffic. Set confirm_drop=true or omit new_dst_ports.";
  if (
    a.new_dst_ports !== undefined &&
    a.new_dst_ports !== "" &&
    a.new_dst_ports.split(",").some((p) => !p.trim())
  )
    return "Error: Invalid destination port list.";
  if (a.new_vrf && !a.confirm_vrf_change)
    return "Error: Review VRF support and CPU redirection, then set confirm_vrf_change=true.";
  if (a.keep_qos_fields !== undefined && !a.new_qos_profile)
    return "Error: Supply new_qos_profile with keep_qos_fields.";
  if (a.cpu_high_priority && !(a.redirect_to_cpu || a.copy_to_cpu))
    return "Error: cpu_high_priority requires redirect_to_cpu or copy_to_cpu.";
  if (!prestera.supplied(a)) return;
  const args = await inspectArguments(`/interface/ethernet/switch/rule/${op}`, ctx).catch(
    () => undefined,
  );
  for (const [input, key] of prestera.names)
    if (a[input] !== undefined && !args?.has(key))
      return `Error: ${key} unavailable. No change sent.`;
}

async function verifyActions(a: SwitchRuleArgs, id: string | undefined, ctx: ToolContext) {
  if (!id) return;
  const error = `Error: Switch rule ${id} action unconfirmed. Inspect the rule before retrying.`;
  if (a.confirm_drop && !(await switchDropVerified(ctx, id))) return error;
  if (!prestera.supplied(a)) return;
  const count = new Cmd(`${scope} print count-only where`).set(".id", id);
  for (const [input, key] of prestera.names) {
    const v = a[input];
    if (typeof v === "boolean") count.raw("and").bool(key, v);
    else if (typeof v === "string") count.raw("and").set(key, v);
  }
  if ((await executeMikrotikCommand(count.build(), ctx).catch(() => "")).trim() !== "1")
    return error;
}

interface SwitchRuleArgs extends Record<string, unknown> {
  confirm_drop?: boolean;
  confirm_vrf_change?: boolean;
  new_vrf?: string;
  keep_qos_fields?: boolean;
  cpu_high_priority?: boolean;
  new_qos_profile?: string;
  rule_id?: string;
  switch?: string;
  ports?: string;
  src_address?: string;
  dst_address?: string;
  src_address6?: string;
  dst_address6?: string;
  src_mac_address?: string;
  dst_mac_address?: string;
  src_port?: string;
  dst_port?: string;
  protocol?: string;
  mac_protocol?: string;
  vlan_header?: string;
  vlan_id?: string | number;
  vlan_priority?: string | number;
  dscp?: string | number;
  traffic_class?: string | number;
  flow_label?: string | number;
  new_dst_ports?: string;
  new_vlan_id?: string | number;
  new_vlan_priority?: string | number;
  redirect_to_cpu?: boolean;
  copy_to_cpu?: boolean;
  mirror?: boolean;
  rate?: string | number;
  comment?: string;
  disabled?: boolean;
}

async function updateSwitchRule(
  a: SwitchRuleArgs & { rule_id: string; unset?: string[] },
  ctx: ToolContext,
): Promise<string> {
  ctx.info(`Updating switch rule: rule_id=${a.rule_id}`);

  if (a.unset?.some((key) => a[key.replaceAll("-", "_")] !== undefined))
    return "Error: Cannot set and unset the same switch rule field.";
  const error = await checkActions(a, "set", ctx);
  if (error) return error;
  const cmd = new Cmd(`${scope} set`).unset(a.unset);
  const put = (key: string, val: string | number | undefined): void => {
    if (val === "") cmd.unset([key]);
    else cmd.opt(key, val);
  };
  cmd.opt("switch", a.switch);
  put("ports", a.ports);
  put("src-address", a.src_address);
  put("dst-address", a.dst_address);
  put("src-address6", a.src_address6);
  put("dst-address6", a.dst_address6);
  put("src-mac-address", a.src_mac_address);
  put("dst-mac-address", a.dst_mac_address);
  put("src-port", a.src_port);
  put("dst-port", a.dst_port);
  put("protocol", a.protocol);
  put("mac-protocol", a.mac_protocol);
  put("vlan-header", a.vlan_header);
  put("vlan-id", a.vlan_id);
  put("vlan-priority", a.vlan_priority);
  put("dscp", a.dscp);
  put("traffic-class", a.traffic_class);
  put("flow-label", a.flow_label);
  if (a.confirm_drop) cmd.set("new-dst-ports", "");
  else put("new-dst-ports", a.new_dst_ports);
  prestera.append(cmd, a);
  put("new-vlan-id", a.new_vlan_id);
  put("new-vlan-priority", a.new_vlan_priority);
  cmd.bool("redirect-to-cpu", a.redirect_to_cpu);
  cmd.bool("copy-to-cpu", a.copy_to_cpu);
  cmd.bool("mirror", a.mirror);
  put("rate", a.rate);
  cmd.opt("comment", a.comment).bool("disabled", a.disabled);
  if (cmd.build() === `${scope} set`) return "No updates specified.";
  const id = await resolveId(a.rule_id, ctx);
  if (!id) return notFoundMessage("Switch rule", a.rule_id, "list_switch_rules");
  const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
  if (looksLikeError(result)) return `Failed to update switch rule: ${result}`;
  const warning = await verifyActions(a, id, ctx);
  if (warning) return warning;
  const details = await executeMikrotikCommand(
    new Cmd(`${scope} print detail where`).set(".id", id).build(),
    ctx,
  );
  if (isEmpty(details) || looksLikeError(details))
    return "Error: Switch rule update unconfirmed. Inspect the rule before retrying.";
  return `Switch rule updated successfully:\n\n${details}`;
}

export const switchRuleTools: ToolModule = [
  defineTool({
    name: "add_switch_rule",
    title: "Add Switch Chip ACL Rule",
    annotations: WRITE,
    description:
      "Creates a hardware switch ACL/redirect rule (`/interface ethernet switch rule add`) " +
      "on the built-in switch chip. Use this to match traffic in hardware at Layer 2/3 on " +
      "specified source ports and redirect, rate-limit, mirror, or drop it without CPU involvement. " +
      "This is NOT a software firewall rule — for software packet filtering use create_filter_rule, " +
      "for address translation use create_nat_rule. Returns the created rule's detail including its `.id`.\n\n" +
      "Arguments:\n" +
      "    switch: the switch chip the rule belongs to, e.g. 'switch1'.\n" +
      "    ports: comma-separated source switch ports the rule matches on, e.g. 'ether1,ether2'.\n" +
      "    new_dst_ports: redirect matched traffic to these ports (omit to leave unset, empty with confirm_drop=true drops packets).\n" +
      "    redirect_to_cpu / copy_to_cpu / mirror: divert exclusively, duplicate, or span\n" +
      "        matched traffic to CPU.\n" +
      "    rate: rate limit in bits/second.\n" +
      "    mac_protocol: e.g. 'ip', 'arp', 'vlan', or an EtherType number.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a static rule from the same switch. Set disabled=true and review inherited actions before enabling.",
      ),
      place_before: addSelectors.place_before,
      switch: z.string().trim().min(1).describe("Owning switch chip, e.g. 'switch1'"),
      ports: z.string().trim().min(1).describe("Comma-separated source ports the rule matches"),
      src_address: z.string().optional().describe("Source IP/mask"),
      dst_address: z.string().optional().describe("Destination IP/mask"),
      src_address6: z.string().optional().describe("Source IPv6 address/mask"),
      dst_address6: z.string().optional().describe("Destination IPv6 address/mask"),
      src_mac_address: z.string().optional().describe("Source MAC/mask"),
      dst_mac_address: z.string().optional().describe("Destination MAC/mask"),
      src_port: z.string().optional().describe("Layer-4 source port(s)"),
      dst_port: z.string().optional().describe("Layer-4 destination port(s)"),
      protocol: z.string().optional().describe("IP protocol, e.g. 'tcp'"),
      mac_protocol: z
        .string()
        .optional()
        .describe("MAC protocol, e.g. 'ip', 'arp', 'vlan' or a number"),
      vlan_header: z
        .enum(["not-present", "present"])
        .optional()
        .describe("Match on VLAN tag presence"),
      vlan_id: switchMatches["vlan-id"].optional(),
      vlan_priority: switchMatches["vlan-priority"].optional(),
      dscp: switchMatches.dscp.optional(),
      traffic_class: switchMatches["traffic-class"].optional(),
      flow_label: switchMatches["flow-label"].optional().describe("IPv6 flow label"),
      new_dst_ports: z
        .string()
        .optional()
        .describe("Redirect target ports. Empty with confirm_drop=true drops traffic."),
      new_vlan_id: switchMatches["new-vlan-id"].optional(),
      ...actions,
      new_vlan_priority: switchMatches["new-vlan-priority"].optional(),
      redirect_to_cpu: z.boolean().optional(),
      copy_to_cpu: z.boolean().optional(),
      mirror: z.boolean().optional(),
      rate: switchMatches.rate.optional().describe("Rate limit in bits/second"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding switch rule: switch=${a.switch}, ports=${a.ports}`);
      if (a.copy_from && !a.disabled) return "Error: Stage a switch rule copy with disabled=true.";
      const error = await checkActions(a, "add", ctx);
      if (error) return error;
      const cmd = new Cmd(`${scope} add`)
        .set("switch", a.switch)
        .set("ports", a.ports)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-address6", a.src_address6)
        .opt("dst-address6", a.dst_address6)
        .opt("src-mac-address", a.src_mac_address)
        .opt("dst-mac-address", a.dst_mac_address)
        .opt("src-port", a.src_port)
        .opt("dst-port", a.dst_port)
        .opt("protocol", a.protocol)
        .opt("mac-protocol", a.mac_protocol)
        .opt("vlan-header", a.vlan_header)
        .opt("vlan-id", a.vlan_id)
        .opt("vlan-priority", a.vlan_priority)
        .opt("dscp", a.dscp)
        .opt("traffic-class", a.traffic_class)
        .opt("flow-label", a.flow_label)
        .opt("new-dst-ports", a.new_dst_ports)
        .opt("new-vlan-id", a.new_vlan_id)
        .opt("new-vlan-priority", a.new_vlan_priority)
        .bool("redirect-to-cpu", a.redirect_to_cpu)
        .bool("copy-to-cpu", a.copy_to_cpu)
        .bool("mirror", a.mirror)
        .opt("rate", a.rate)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);

      if (a.copy_from) {
        const source = new Cmd(`${scope} print count-only where`)
          .set(".id", a.copy_from)
          .raw("and !dynamic and")
          .set("switch", a.switch);
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Expected a static source rule on the selected switch.";
        cmd.set("copy-from", a.copy_from);
      }
      if (a.confirm_drop) cmd.set("new-dst-ports", "");
      prestera.append(cmd, a);
      const result = await executeRuleCreate(scope, cmd, ctx, a.place_before);

      const trimmed = result.trim();

      if (looksLikeError(trimmed)) {
        return `Failed to add switch rule: ${trimmed}`;
      }

      const warning = await verifyActions(a, extractCreatedId(trimmed), ctx);
      if (warning) return warning;
      return readCreatedRule(scope, trimmed, "Switch rule", ctx, a.place_before);
    },
  }),

  defineTool({
    name: "list_switch_rules",
    title: "List Switch Chip ACL Rules",
    annotations: READ,
    description:
      "Lists all hardware switch ACL/redirect rules (`/interface ethernet switch rule print`) " +
      "on the switch chip. Use this to audit or discover existing rules before adding or updating. " +
      "Optional filters narrow by switch chip name, port name substring, or disabled-only status. " +
      "For software firewall rules use list_filter_rules; for NAT rules use list_nat_rules. " +
      "Returns a formatted table of all matching rules including their `.id` values needed by " +
      "get_switch_rule, update_switch_rule, remove_switch_rule, enable_switch_rule, and disable_switch_rule.",
    inputSchema: {
      switch_filter: z.string().optional(),
      ports_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing switch rules");
      const filters: string[] = [];
      if (a.switch_filter) filters.push(`switch=${quoted(a.switch_filter)}`);
      if (a.ports_filter) filters.push(`ports~${quoted(a.ports_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");

      const result = await executeMikrotikCommand(
        `/interface ethernet switch rule print show-ids${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No switch rules found matching the criteria."
        : `SWITCH RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_switch_rule",
    title: "Get Switch Chip ACL Rule Detail",
    annotations: READ,
    description:
      "Fetches full detail of a single hardware switch ACL/redirect rule " +
      "(`/interface ethernet switch rule print detail where .id=…`). " +
      "Use this to inspect all match criteria and action fields of one rule. " +
      "`rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). " +
      "For a tabular overview of all rules use list_switch_rules; " +
      "for software firewall rule detail use get_filter_rule.",
    inputSchema: {
      rule_id: z.string().describe("RouterOS '.id', e.g. '*1' or '0'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting switch rule: rule_id=${a.rule_id}`);
      const id = await resolveId(a.rule_id, ctx);
      if (!id) return notFoundMessage("Switch rule", a.rule_id, "list_switch_rules");
      const result = await executeMikrotikCommand(
        new Cmd(`${scope} print detail where`).set(".id", id).build(),
        ctx,
      );
      return isEmpty(result)
        ? `Switch rule '${a.rule_id}' not found.`
        : `SWITCH RULE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_switch_rule",
    title: "Update Switch Chip ACL Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing hardware switch ACL/redirect rule " +
      "(`/interface ethernet switch rule set`) by `.id`. " +
      "Use this to change match criteria (ports, addresses, VLAN, protocol) or actions " +
      "(redirect target ports, mirror, rate limit, disabled state). " +
      "An empty new_dst_ports clears redirection unless confirm_drop=true. Use unset to clear optional matches. " +
      "`rule_id` takes the `.id` from list_switch_rules. Returns the updated rule's full detail. " +
      "For software firewall rule edits use update_filter_rule; " +
      "to only toggle the enabled state use enable_switch_rule or disable_switch_rule.",
    inputSchema: {
      unset: unsetProperties,
      rule_id: z.string(),
      switch: z.string().optional(),
      ports: z.string().optional(),
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      src_address6: z.string().optional(),
      dst_address6: z.string().optional(),
      src_mac_address: z.string().optional(),
      dst_mac_address: z.string().optional(),
      src_port: z.string().optional(),
      dst_port: z.string().optional(),
      protocol: z.string().optional(),
      mac_protocol: z.string().optional(),
      vlan_header: z.enum(["not-present", "present"]).optional(),
      vlan_id: switchMatches["vlan-id"].or(z.literal("")).optional(),
      vlan_priority: switchMatches["vlan-priority"].or(z.literal("")).optional(),
      dscp: switchMatches.dscp.or(z.literal("")).optional(),
      traffic_class: switchMatches["traffic-class"].or(z.literal("")).optional(),
      flow_label: switchMatches["flow-label"].or(z.literal("")).optional(),
      new_dst_ports: z.string().optional(),
      new_vlan_id: switchMatches["new-vlan-id"].or(z.literal("")).optional(),
      ...actions,
      new_vlan_priority: switchMatches["new-vlan-priority"].or(z.literal("")).optional(),
      redirect_to_cpu: z.boolean().optional(),
      copy_to_cpu: z.boolean().optional(),
      mirror: z.boolean().optional(),
      rate: switchMatches.rate.or(z.literal("")).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return updateSwitchRule(a, ctx);
    },
  }),

  defineTool({
    name: "remove_switch_rule",
    title: "Remove Switch Chip ACL Rule",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a hardware switch ACL/redirect rule " +
      "(`/interface ethernet switch rule remove`) by `.id`. " +
      "Performs an existence check first and returns an error if the rule is not found. " +
      "`rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). " +
      "To keep the rule but stop it from matching use disable_switch_rule instead. " +
      "For removing software firewall rules use remove_filter_rule.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing switch rule: rule_id=${a.rule_id}`);
      const id = await resolveId(a.rule_id, ctx);
      if (!id) return notFoundMessage("Switch rule", a.rule_id, "list_switch_rules");
      const result = await executeMikrotikCommand(
        new Cmd(`${scope} remove`).set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove switch rule: ${result}`;
      return `Switch rule '${a.rule_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_switch_rule",
    title: "Enable Switch Chip ACL Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-enables a previously disabled hardware switch ACL/redirect rule " +
      "(`/interface ethernet switch rule set … disabled=no`). " +
      "Use this to activate a rule without recreating it. " +
      "`rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). " +
      "To deactivate a rule without deleting it use disable_switch_rule; " +
      "to permanently delete use remove_switch_rule. Returns the updated rule's full detail.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateSwitchRule({ rule_id: a.rule_id, disabled: false }, ctx);
    },
  }),

  defineTool({
    name: "disable_switch_rule",
    title: "Disable Switch Chip ACL Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Deactivates a hardware switch ACL/redirect rule without deleting it " +
      "(`/interface ethernet switch rule set … disabled=yes`). " +
      "Use this to temporarily suspend a rule's match/action while preserving its configuration. " +
      "`rule_id` takes the `.id` from list_switch_rules (e.g. '*1'). " +
      "To reactivate the rule use enable_switch_rule; to permanently delete use remove_switch_rule. " +
      "Returns the updated rule's full detail.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      return updateSwitchRule({ rule_id: a.rule_id, disabled: true }, ctx);
    },
  }),
  rowOperation({
    name: "manage_switch_vlan",
    title: "Manage switch vlan",
    ...switchTableChecks("vlan"),
    operation: "manage",
    description:
      "Manage switch-chip VLAN membership. Add requires ports and vlan_id. On rbswitch/oldswitch also specify switch and optionally independent_learning. On CRS1xx/2xx omit switch and use svl, learn, flood or qos_group. Confirm management reachability first.",
    fields: {
      copy_from: addSelectors.copy_from,
      switch: z.string().trim().min(1).optional(),
      ports: switchPortNames,
      vlan_id: z
        .int()
        .min(0)
        .max(4095)
        .optional()
        .describe("Use 1..4094 on CRS. IDs 0 and 4095 require the switch-specific VLAN table."),
      independent_learning: z.boolean().optional(),
      svl: z.boolean().optional().describe("Share MAC learning across VLANs on CRS."),
      learn: z.boolean().optional().describe("Enable source MAC learning for this VLAN."),
      flood: z
        .boolean()
        .optional()
        .describe(
          "Force flooding within the VLAN, ignoring destination MAC lookup. Review isolation and capacity first.",
        ),
      qos_group: profileName.optional().describe("CRS QoS group name or none."),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    required: ["ports", "vlan_id"],
  }),
  rowOperation({
    name: "manage_switch_host",
    title: "Manage switch host",
    path: "/interface ethernet switch host",
    operation: "manage",
    description:
      "Manage explicit switch host entries on supported chips. Add requires switch, ports and mac_address.",
    staticOnly: true,
    validate(a) {
      if (!a.copy_from) return;
      if (["mirror", "copy_to_cpu", "redirect_to_cpu", "drop"].some((k) => a[k] !== false))
        return "Explicitly set mirror, copy_to_cpu, redirect_to_cpu and drop to false when copying an active host.";
    },
    fields: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a static host. Set mirror, copy_to_cpu, redirect_to_cpu and drop to false. Takes effect immediately.",
      ),
      switch: z.string().trim().min(1).optional(),
      ports: z.string().trim().min(1).optional(),
      vlan_id: hostVlan.optional(),
      mac_address: z.mac().optional(),
      drop: z.boolean().optional(),
      mirror: z.boolean().optional(),
      copy_to_cpu: z.boolean().optional(),
      redirect_to_cpu: z.boolean().optional(),
      share_vlan_learned: z.boolean().optional(),
    },
    required: ["switch", "ports", "mac_address"],
  }),
  defineTool({
    name: "move_switch_rule",
    title: "Move a switch rule",
    annotations: DESTRUCTIVE,
    description:
      "Move one switch ACL rule immediately before another. Supply two stable .id values and confirm. Checks membership and reads the resulting order back.",
    inputSchema: {
      rule_id: stableId,
      destination: stableId.describe("Stable .id to place the rule before"),
      confirm: z.boolean(),
    },
    async handler(a, ctx) {
      return moveBefore(
        {
          menu: "/interface/ethernet/switch/rule",
          id: a.rule_id,
          before_id: a.destination,
          confirm: a.confirm,
        },
        ctx,
      );
    },
  }),
];
