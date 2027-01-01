/** Policy routing rules — `/routing rule` (RouterOS v7). */
import { addPolicy, changePolicy } from "./_routing-policy";
import { rowId } from "./_row-operation";
import { addSelectors } from "./_create-rule";
import { isRouterOS6, printWithRowIds } from "../core/routeros-v6";
import { unsetProperties, routerUint32, routingMatch } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, isEmpty, commandUnsupported, quoted, quoteValue } from "../core/routeros";

const UNSUPPORTED = "Routing rules are not available on this device.";

const ACTIONS = ["lookup", "lookup-only-in-table", "drop", "unreachable", "mangle"] as const;
const ruleOptions = {
  chain: z.string().trim().min(1).optional().describe("Decision chain. RouterOS defaults to user."),
  vrf: z.boolean().optional(),
  realm: routerUint32.optional(),
  min_prefix: routerUint32
    .optional()
    .describe(
      "Hide routes by prefix length. Values above 128 can be stored but exceed both IP address widths.",
    ),
};

function ruleFields(a: {
  action?: string;
  table?: string;
  src_address?: string;
  dst_address?: string;
  routing_mark?: string;
  interface?: string;
  min_prefix?: number;
  chain?: string;
  realm?: number;
  vrf?: boolean;
  disabled?: boolean;
  comment?: string;
}) {
  return {
    action: a.action,
    table: a.table,
    "src-address": a.src_address,
    "dst-address": a.dst_address,
    "routing-mark": a.routing_mark,
    interface: a.interface,
    "min-prefix": a.min_prefix,
    chain: a.chain,
    realm: a.realm,
    vrf: a.vrf,
    comment: a.comment,
    disabled: a.disabled,
  };
}
async function rulePath(ctx: Parameters<typeof isRouterOS6>[0]) {
  return (await isRouterOS6(ctx)) ? ("/ip route rule" as const) : ("/routing rule" as const);
}

export const routingRuleTools: ToolModule = [
  defineTool({
    name: "list_routing_rules",
    title: "List Policy Routing Rules",
    annotations: READ,
    description:
      "List policy routing rules (`/routing rule`) — the ordered table that steers packets into specific " +
      "routing tables based on src/dst prefix, incoming interface, or routing-mark. Rules are evaluated " +
      "top-down; RouterOS 6 uses /ip route rule. For static routes in the main table use " +
      "`list_routes`; for IPv6 static routes use `list_ipv6_routes`. Returns all matching rules with full " +
      "detail, including `.id` values needed by `get_routing_rule`, `update_routing_rule`, " +
      "`remove_routing_rule`, and `set_routing_rule_enabled`.",
    inputSchema: {
      table_filter: z.string().optional().describe("Match rules targeting this table"),
      disabled_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const menu = await rulePath(ctx);
      ctx.info("Listing routing rules");
      const filters: string[] = [];
      if (a.table_filter) filters.push(`table=${quoted(a.table_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      const result = await executeMikrotikCommand(
        await printWithRowIds(`${menu} print detail show-ids${whereClause(filters)}`, ctx),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No routing rules found." : `ROUTING RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_routing_rule",
    title: "Get Policy Routing Rule",
    annotations: READ,
    description:
      "Fetch full detail for a single policy routing rule (`/routing rule`) by its `.id` " +
      "(obtain the `.id` from `list_routing_rules`). RouterOS 6 uses /ip route rule. " +
      "For static route details use `get_route`. Returns the rule's complete property set, or a not-found " +
      "message if the id does not exist.",
    inputSchema: {
      rule_id: rowId.describe('Rule id from list output, e.g. "*3"'),
    },
    async handler(a, ctx) {
      const menu = await rulePath(ctx);
      ctx.info(`Getting routing rule: ${a.rule_id}`);
      const result = await executeMikrotikCommand(
        await printWithRowIds(
          `${menu} print detail show-ids where .id=${quoteValue(a.rule_id)}`,
          ctx,
        ),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? `Routing rule '${a.rule_id}' not found.`
        : `ROUTING RULE:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_routing_rule",
    title: "Add Policy Routing Rule",
    annotations: WRITE,
    description:
      "Add a policy routing rule (`/routing rule add`) to steer matched packets into a specific routing table. " +
      "Rules are evaluated top-down: `action=lookup` consults `table` then falls through to lower-priority " +
      "tables on no match; `lookup-only-in-table` stops at that table; `drop`/`unreachable` discard the packet. " +
      'Match on `src_address` (e.g. `"192.168.10.0/24"`), `dst_address`, `routing_mark`, or incoming ' +
      "`interface`. Use `place_before` with a rule `.id` to control insertion order. RouterOS 6 uses /ip route rule. For static routes in the main or a named table use `add_route`; for IPv6 static " +
      "routes use `add_ipv6_route`. Returns the new rule's `.id`.",
    inputSchema: {
      action: z
        .enum(ACTIONS)
        .optional()
        .describe("Defaults to lookup for new rules. Copies inherit the source action."),
      table: z
        .string()
        .min(1)
        .optional()
        .describe("Exact routing table or local for lookup actions"),
      src_address: routingMatch.optional().describe('Source prefix, e.g. "192.168.10.0/24"'),
      dst_address: routingMatch.optional().describe("Destination prefix"),
      routing_mark: z.string().optional().describe("Match packets carrying this routing-mark"),
      interface: z.string().optional().describe("Match this incoming interface"),
      ...ruleOptions,
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
      place_before: z
        .string()
        .regex(/^(?:\*[0-9a-fA-F]+|\d+)$/)
        .optional()
        .describe("Insert before a rule ID or row number. Prefer a stable .id."),
    },
    async handler(a, ctx) {
      return addPolicy(
        ctx,
        await rulePath(ctx),
        ruleFields({ ...a, action: a.action ?? (a.copy_from ? undefined : "lookup") }),
        a,
      );
    },
  }),

  defineTool({
    name: "update_routing_rule",
    title: "Update Policy Routing Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify an existing policy routing rule (`/routing rule set`) by its `.id` (obtain from `list_routing_rules`). " +
      'Pass `""` for `src_address`, `dst_address`, `routing_mark` or `interface` to clear that field. ' +
      "RouterOS 6 uses /ip route rule. For updating static routes use `update_route`. " +
      "Returns the rule's updated detail after applying changes.",
    inputSchema: {
      unset: unsetProperties,
      rule_id: rowId.describe('Rule id, e.g. "*3"'),
      action: z.enum(ACTIONS).optional(),
      table: z
        .string()
        .optional()
        .describe("Exact lookup table. Only RouterOS 6 accepts empty text to clear."),
      src_address: z.union([routingMatch, z.literal("")]).optional(),
      dst_address: z.union([routingMatch, z.literal("")]).optional(),
      routing_mark: z.string().optional(),
      interface: z.string().optional(),
      ...ruleOptions,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return changePolicy(ctx, await rulePath(ctx), a, ruleFields(a), a.unset);
    },
  }),

  defineTool({
    name: "remove_routing_rule",
    title: "Remove Policy Routing Rule",
    annotations: DESTRUCTIVE,
    description:
      "Delete a policy routing rule (`/routing rule remove`) by its `.id` (obtain from `list_routing_rules`). " +
      "This is irreversible — confirm the correct rule with `get_routing_rule` before removing. RouterOS 6 uses /ip route rule. For removing static routes use `remove_route`. Returns a confirmation message on success.",
    inputSchema: { rule_id: rowId.describe('Rule id, e.g. "*3"') },
    async handler(a, ctx) {
      return changePolicy(ctx, await rulePath(ctx), a);
    },
  }),

  defineTool({
    name: "set_routing_rule_enabled",
    title: "Enable or Disable Policy Routing Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable or disable a policy routing rule (`/routing rule set disabled=yes/no`) by its `.id` " +
      "(obtain from `list_routing_rules`). Set `enabled=true` to activate or `enabled=false` to temporarily " +
      "suspend the rule without deleting it. RouterOS 6 uses /ip route rule. To permanently " +
      "delete a rule use `remove_routing_rule`. Returns a confirmation of the new enabled/disabled state.",
    inputSchema: {
      rule_id: rowId.describe('Rule id, e.g. "*3"'),
      enabled: z.boolean().describe("true to enable, false to disable"),
    },
    async handler(a, ctx) {
      return changePolicy(ctx, await rulePath(ctx), a, { disabled: !a.enabled });
    },
  }),
];
