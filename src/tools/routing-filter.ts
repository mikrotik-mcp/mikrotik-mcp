/** Routing filters — `/routing filter rule`, `select-rule`, `num-list` (RouterOS v7). */
import { knownCommunities, reviewRequest, wizardCommand } from "./_filter-wizard";
import { isRouterOS6 } from "../core/routeros-v6";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
} from "../core/registry";
import { bgpRd, unsetProperties } from "../core/schema";
import { ruleResolver } from "./_resolve-rule-id";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import {
  readBackUnavailable,
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
} from "../core/routeros";

const UNSUPPORTED =
  "Routing filters are not available on this device (requires RouterOS v7 with the routing package).";

const numList = "/routing filter num-list";
const standardList = "/routing/filter/community-list";
const extendedList = "/routing/filter/community-ext-list";
const largeList = "/routing/filter/community-large-list";
export const filterLists = [standardList, extendedList, largeList, "/routing/filter/num-list"];
export const filterListWarning =
  "On CHR 7.17.2, 7.25.3 and 7.26rc4 omitted fields persist. For community lists, choose either communities or regexp. Check dependent routing rules before changing an active list.";

const maxUnsigned = 0xffffffffffffffffn;
/** RouterOS treats leading zeroes in numeric ranges as octal. */
function canonicalRange(value: string) {
  const parts = value.split("-");
  if (
    parts.length > 2 ||
    !parts.every((part) => /^(?:0|[1-9]\d{0,19}|0x[\da-f]{1,16})$/i.test(part))
  )
    return;
  const [lo, hi = lo] = parts.map(BigInt);
  if (lo <= hi && hi <= maxUnsigned) return lo === hi ? String(lo) : `${lo}-${hi}`;
}
export const filterRange = z
  .string()
  .refine(canonicalRange)
  .describe(
    "One unsigned 64-bit integer or ascending range such as 65000-65010. Use decimal without leading zeroes or hexadecimal with 0x.",
  );

/** Convert documented names and integers to exact RouterOS community values. */
function communityValue(menu: string, value: string) {
  if (menu === standardList) {
    if (value === "local-as") return "no-export-subconfed";
    if (knownCommunities.has(value)) return value;
  }
  if (menu === extendedList) {
    if (/^(rt|soo):/.test(value)) {
      const target = value.slice(value.indexOf(":") + 1);
      return bgpRd.safeParse(target).success && target !== "0:0" ? value : undefined;
    }
    if (!/^(?:-?\d{1,20}|0x[\da-f]{1,16})$/i.test(value)) return;
    const raw = BigInt(value);
    if (raw < -(1n << 63n) || raw > maxUnsigned) return;
    // CHR clamps positive raw values above INT64_MAX. Negative inputs preserve all 64 bits.
    return String(BigInt.asIntN(64, raw));
  }
  const parts = value.split(":");
  const large = menu === largeList;
  if (
    parts.length !== (large ? 3 : 2) ||
    !parts.every(
      (part) =>
        /^(?:\d{1,10}|0x[\da-f]{1,8})$/i.test(part) && Number(part) <= (large ? 4294967295 : 65535),
    )
  )
    return;
  return parts.map(Number).join(":");
}

/** Normalize add, edit and reset before any list mutation. */
export function prepareFilterList(
  menu: string,
  changes: Record<string, string | boolean | number>,
  creating: boolean,
) {
  if (
    (creating || changes.list !== undefined) &&
    (typeof changes.list !== "string" || !changes.list.trim())
  )
    return "Error: Supply a nonempty routing filter list name.";
  if (menu === "/routing/filter/num-list") {
    if (changes.range !== undefined) {
      const range = canonicalRange(String(changes.range));
      if (!range || (typeof changes.range === "number" && !Number.isSafeInteger(changes.range)))
        return `Error: ${filterRange.description}`;
      changes.range = range;
    }
    return;
  }
  if (changes.communities !== undefined && changes.regexp !== undefined)
    return "Error: Supply either communities or regexp. Each replaces the other.";
  if (
    creating &&
    (changes.communities === undefined || changes.communities === "") &&
    !changes.regexp
  )
    return "Error: Supply communities or regexp for the new entry.";
  if (changes.regexp !== undefined && typeof changes.regexp !== "string")
    return "Error: Supply a text regexp.";
  if (changes.communities !== undefined && changes.communities !== "") {
    if (typeof changes.communities === "number" && !Number.isSafeInteger(changes.communities))
      return "Error: Supply raw community integers as exact strings.";
    const values = String(changes.communities)
      .split(",")
      .map((token) => communityValue(menu, token.trim()));
    if (values.includes(undefined))
      return "Error: Invalid communities. Use AS:value or a well-known name for standard lists, three uint32 values for large lists, and rt:target, soo:target or raw 64-bit integers for extended lists.";
    changes.communities = values.join(",");
  }
}

/** Match the active form and all supplied properties on the exact row. */
export async function verifyFilterList(
  ctx: ToolContext,
  path: string,
  id: string,
  fields: {
    list?: string;
    range?: string;
    communities?: string;
    regexp?: string;
    comment?: string;
    disabled?: boolean;
  },
  unset: string[] = [],
) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (fields.disabled !== undefined) check.raw("and").switch("disabled", fields.disabled);
  for (const key of ["list", "range", "comment", "communities", "regexp"] as const) {
    let value = fields[key];
    if (key === "communities" || key === "regexp") {
      if (
        value === undefined &&
        (unset.length || fields.communities !== undefined || fields.regexp !== undefined)
      )
        value = "";
      if (key === "communities" && value)
        value = value
          .split(",")
          .map((v) => (v.startsWith("-") ? String(BigInt.asUintN(64, BigInt(v))) : v))
          .join(";");
    }
    if (value !== undefined) check.raw("and").raw(`([:tostr $"${key}"]=${quoted(value)})`);
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Routing filter list entry unconfirmed. Read the row before retrying.";
}

const filterChain = z.string().min(1);
const ruleReference = z
  .string()
  .regex(/^(?:\*[0-9a-fA-F]+|\d+)$/)
  .describe("Stable rule .id or zero-based row position. Prefer the .id.");
async function missingRule(menu: string, ctx: ToolContext) {
  const result = await executeMikrotikCommand(new Cmd(`${menu} print count-only`).build(), ctx);
  return commandUnsupported(result)
    ? UNSUPPORTED
    : "Error: Routing filter rule not found. Refresh list_routing_filter_rules.";
}

/** Check the saved expression on the selected row even if other rules have the same chain. */
export async function filterMismatch(
  ctx: ToolContext,
  menu: string,
  id: string,
  fields: { chain?: string; rule?: string; comment?: string; disabled?: boolean },
) {
  const check = new Cmd(`${menu} print count-only where`).set(".id", id);
  if (fields.chain !== undefined) check.raw("and").set("chain", fields.chain);
  if (fields.rule !== undefined)
    check.raw("and").set(menu === "/routing filter" ? "action" : "rule", fields.rule);
  if (fields.disabled !== undefined) check.raw("and").bool("disabled", fields.disabled);
  if (fields.comment === "") check.raw("and !comment");
  else if (fields.comment !== undefined) check.raw("and").set("comment", fields.comment);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return `Error: Routing filter rule ${id} unconfirmed. Inspect the row before retrying.`;
}

export const routingFilterTools: ToolModule = [
  // ── Filter rules (chain + script-like rule) ───────────────────────────────
  defineTool({
    name: "list_routing_filter_rules",
    title: "List Routing Filter Rules",
    annotations: READ,
    description:
      "Lists routing filter rules (`/routing filter rule`) — the script-expression match/action chains used as " +
      "BGP/OSPF input and output filters on RouterOS v7. Each rule belongs to a named chain (e.g. `bgp-in`) " +
      "and is written as a script-like expression such as `if (dst in 10.0.0.0/8) { set distance 30; accept }`. " +
      "Returns all rules with their chain, expression, comment, and enabled state; narrow by chain with `chain_filter`. " +
      "For route selection actions use list_routing_filter_select_rules; " +
      "for IPv4 packet firewall rules use list_filter_rules; for routing policy rules use list_routing_rules.",
    inputSchema: {
      chain_filter: z.string().optional().describe("Show only rules in this chain"),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing filter" : "/routing filter rule";
      ctx.info("Listing routing filter rules");
      const filters: string[] = [];
      if (a.chain_filter) filters.push(`chain=${quoted(a.chain_filter)}`);
      const result = await executeMikrotikCommand(
        `${menu} print detail${legacy ? "" : " show-ids"}${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No routing filter rules found."
        : `ROUTING FILTER RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_routing_filter_rule",
    title: "Add Routing Filter Rule",
    annotations: WRITE,
    description:
      "Adds a routing filter rule to a named chain (`/routing filter rule add`) — defines the match/action " +
      "script expressions that BGP/OSPF consult as input/output filters on RouterOS v7. " +
      '`rule` is the full script expression, e.g. `"if (dst-len <= 24) { accept } else { reject }"`. ' +
      "Specifying a new `chain` name implicitly creates that chain; reference it from a BGP/OSPF filter setting. " +
      "`place_before` takes a `.id` from list_routing_filter_rules to control insertion order. " +
      "Returns the new rule's `.id` on success. For route selection actions use list_routing_filter_select_rules.",
    inputSchema: {
      chain: filterChain.describe("Filter chain name, e.g. 'bgp-in'"),
      rule: z
        .string()
        .describe('Match/action expression, e.g. "if (dst-len <= 24) { accept } else { reject }"'),
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
      place_before: ruleReference
        .optional()
        .describe("Insert before a stable rule ID or zero-based row position."),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.copy_from) return "Error: copy_from requires RouterOS v7.";
      if (legacy && a.rule !== undefined && !/^(accept|discard|reject);?$/.test(a.rule.trim()))
        return "Error: RouterOS 6 supports only simple accept, discard or reject actions here.";
      const menu = legacy ? "/routing filter" : "/routing filter rule";
      ctx.info(`Adding routing filter rule to chain ${a.chain}`);
      const cmd = new Cmd(`${menu} add`)
        .set("chain", a.chain)
        .set(legacy ? "action" : "rule", legacy ? a.rule.trim().replace(/;$/, "") : a.rule)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (!legacy) {
        const before =
          a.place_before && /^\d+$/.test(a.place_before)
            ? await ruleResolver(menu)(a.place_before, ctx)
            : a.place_before;
        if (before === null) return missingRule(menu, ctx);
        return addVerifiedRow(
          menu,
          cmd,
          ctx,
          { copy_from: a.copy_from, place_before: before },
          (id) => filterMismatch(ctx, menu, id, a),
        );
      }
      cmd.opt("place-before", a.place_before);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to add routing filter rule: ${result}`;
      const t = result.trim();
      return t ? `Routing filter rule added (id ${t}).` : "Routing filter rule added successfully.";
    },
  }),

  defineTool({
    name: "update_routing_filter_rule",
    title: "Update Routing Filter Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing routing filter rule's chain, script expression, comment, or enabled state " +
      "(`/routing filter rule set`) on RouterOS v7. `rule_id` takes the `.id` from list_routing_filter_rules " +
      '(e.g. `"*3"`). Returns the updated rule\'s full detail. ' +
      "To toggle only enabled/disabled state use set_routing_filter_rule_enabled.",
    inputSchema: {
      unset: unsetProperties.describe(
        "On v7 list only rule or comment. Both are cleared with an empty string. Omit cleared fields from the update.",
      ),
      rule_id: ruleReference,
      chain: filterChain.optional(),
      rule: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.rule !== undefined && !/^(accept|discard|reject);?$/.test(a.rule.trim()))
        return "Error: RouterOS 6 supports only simple accept, discard or reject actions here.";
      const menu = legacy ? "/routing filter" : "/routing filter rule";
      ctx.info(`Updating routing filter rule ${a.rule_id}`);
      // CHR rejects !rule and !comment. Empty strings clear these fields.
      if (
        !legacy &&
        a.unset?.some(
          (key: string) => (key !== "rule" && key !== "comment") || a[key] !== undefined,
        )
      )
        return "Error: Only rule and comment can be cleared. Omit the field from the update when using unset.";
      const rule = legacy
        ? a.rule?.trim().replace(/;$/, "")
        : a.unset?.includes("rule")
          ? ""
          : a.rule;
      const comment = !legacy && a.unset?.includes("comment") ? "" : a.comment;
      if (
        a.chain === undefined &&
        rule === undefined &&
        comment === undefined &&
        a.disabled === undefined &&
        !a.unset?.length
      )
        return "No updates specified.";
      const id = await ruleResolver(menu)(a.rule_id, ctx);
      if (!id) return missingRule(menu, ctx);
      const cmd = new Cmd(`${menu} set`).set("numbers", id).opt("chain", a.chain);
      if (rule !== undefined) cmd.set(legacy ? "action" : "rule", rule);
      const built = cmd
        .opt("comment", comment)
        .bool("disabled", a.disabled)
        .unset(legacy ? a.unset : undefined)
        .build();

      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update routing filter rule: ${result}`;
      const error = await filterMismatch(ctx, menu, id, { ...a, rule, comment });
      if (error) return error;
      const read = new Cmd(`${menu} print detail${legacy ? "" : " show-ids"} where`).set(".id", id);
      const details = await executeMikrotikCommand(read.build(), ctx);
      if (readBackUnavailable(details))
        return `Error: Rule ${id} matched but details are unavailable. Read the list before retrying.`;
      return `Routing filter rule updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_routing_filter_rule",
    title: "Remove Routing Filter Rule",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a routing filter rule (`/routing filter rule remove`) on RouterOS v7. " +
      '`rule_id` takes the `.id` from list_routing_filter_rules (e.g. `"*3"`). ' +
      "This is destructive — the rule cannot be recovered. " +
      "To deactivate without deleting use set_routing_filter_rule_enabled.",
    inputSchema: { rule_id: ruleReference },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing filter" : "/routing filter rule";
      ctx.info(`Removing routing filter rule ${a.rule_id}`);
      const id = await ruleResolver(menu)(a.rule_id, ctx);
      if (!id) return missingRule(menu, ctx);
      const result = await executeMikrotikCommand(
        new Cmd(`${menu} remove`).set("numbers", id).build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove routing filter rule: ${result}`;
      const check = new Cmd(`${menu} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Removal unconfirmed. Refresh list_routing_filter_rules.";
      return `Routing filter rule '${id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "set_routing_filter_rule_enabled",
    title: "Enable or Disable Routing Filter Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables or disables a routing filter rule (`/routing filter rule set disabled=`) on RouterOS v7 " +
      'without removing it. `rule_id` takes the `.id` from list_routing_filter_rules (e.g. `"*3"`). ' +
      "Set `enabled=true` to activate or `enabled=false` to deactivate. " +
      "To permanently delete a rule use remove_routing_filter_rule; " +
      "to modify the rule's chain or expression use update_routing_filter_rule.",
    inputSchema: {
      rule_id: ruleReference,
      enabled: z.boolean(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing filter" : "/routing filter rule";
      ctx.info(`Setting routing filter rule ${a.rule_id} enabled=${a.enabled}`);
      const id = await ruleResolver(menu)(a.rule_id, ctx);
      if (!id) return missingRule(menu, ctx);
      const cmd = new Cmd(`${menu} set`).set("numbers", id).bool("disabled", !a.enabled);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update routing filter rule: ${result}`;
      return (
        (await filterMismatch(ctx, menu, id, { disabled: !a.enabled })) ??
        `Routing filter rule '${id}' ${a.enabled ? "enabled" : "disabled"}.`
      );
    },
  }),

  // ── Select-rules (chain dispatch) ─────────────────────────────────────────
  defineTool({
    name: "list_routing_filter_select_rules",
    title: "List Routing Filter Select-Rules",
    annotations: READ,
    description:
      "Lists RouterOS v7 route selection rules (`/routing filter select-rule`) and their do-* actions. " +
      "Use chain_filter for an exact chain name. Use add_routeros_item or edit_routeros_item with " +
      "/routing/filter/select-rule to group, compare, take or filter routes. For script expressions use list_routing_filter_rules.",
    inputSchema: {
      chain_filter: z.string().optional().describe("Show only selection rules in this chain"),
    },
    async handler(a, ctx) {
      ctx.info("Listing routing filter select-rules");
      const cmd = new Cmd("/routing filter select-rule print detail");
      if (a.chain_filter !== undefined) cmd.raw("where").set("chain", a.chain_filter);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No routing filter select-rules found."
        : `ROUTING FILTER SELECT-RULES:\n\n${result}`;
    },
  }),

  // ── Num-lists (named numeric/prefix range lists) ──────────────────────────
  defineTool({
    name: "list_routing_filter_num_lists",
    title: "List Routing Filter Num-Lists",
    annotations: READ,
    description:
      "Lists routing filter num-lists (`/routing filter num-list`) — named sets of numeric ranges " +
      "(AS numbers, BGP communities, prefix lengths) that routing filter rules can match against by name on RouterOS v7. " +
      "Optionally filter to a specific named list with `list_filter`. " +
      "Returns each entry's list name, range, and comment. " +
      "To add entries use add_routing_filter_num_list; to view the rules that reference these lists use list_routing_filter_rules.",
    inputSchema: {
      list_filter: z.string().optional().describe("Show only entries of this named list"),
    },
    async handler(a, ctx) {
      ctx.info("Listing routing filter num-lists");
      const filters: string[] = [];
      if (a.list_filter) filters.push(`list=${quoted(a.list_filter)}`);
      const result = await executeMikrotikCommand(
        `/routing filter num-list print detail show-ids${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No routing filter num-lists found."
        : `ROUTING FILTER NUM-LISTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_routing_filter_num_list",
    title: "Add Routing Filter Num-List Entry",
    annotations: WRITE,
    description:
      "Adds a numeric range entry to a named num-list (`/routing filter num-list add`) on RouterOS v7. " +
      "Num-lists hold AS numbers, BGP communities, or prefix lengths that routing filter rules match by list name. " +
      "`list` is the target num-list name (created implicitly if new); " +
      '`range` is a single value or hyphen-separated range (e.g. `"65000-65010"` or `"100"`). ' +
      "Returns the new entry's `.id`. " +
      "To view existing entries use list_routing_filter_num_lists; to remove an entry use remove_routing_filter_num_list.",
    inputSchema: {
      ...addSelectors,
      disabled: z.boolean().optional(),
      list: z
        .string()
        .refine((value) => !!value.trim())
        .describe("Num-list name to add to"),
      range: filterRange,
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding num-list entry to ${a.list}`);
      const range = canonicalRange(a.range);
      if (!range) return `Error: ${filterRange.description}`;
      const cmd = new Cmd("/routing filter num-list add")
        .set("list", a.list)
        .set("range", range)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addVerifiedRow(numList, cmd, ctx, a, (id) =>
        verifyFilterList(ctx, numList, id, { ...a, range }),
      );
    },
  }),

  defineTool({
    name: "remove_routing_filter_num_list",
    title: "Remove Routing Filter Num-List Entry",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a numeric range entry from a num-list (`/routing filter num-list remove`) on RouterOS v7. " +
      '`entry_id` takes the `.id` from list_routing_filter_num_lists (e.g. `"*3"`). ' +
      "Removing an entry affects any routing filter rule that matches against the parent list by name. " +
      "To add entries use add_routing_filter_num_list.",
    inputSchema: {
      entry_id: ruleReference.describe(
        "One stable .id from list_routing_filter_num_lists or one zero-based row position.",
      ),
    },
    async handler(a, ctx) {
      ctx.info(`Removing num-list entry ${a.entry_id}`);
      const id = await ruleResolver(numList)(a.entry_id, ctx);
      if (!id)
        return commandUnsupported(await executeMikrotikCommand(`${numList} print count-only`, ctx))
          ? UNSUPPORTED
          : "Error: Entry not found. Refresh list_routing_filter_num_lists.";
      const result = await executeMikrotikCommand(
        new Cmd(`${numList} remove`).set("numbers", id).build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove num-list entry: ${result}`;
      const check = new Cmd(`${numList} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Removal unconfirmed. Refresh list_routing_filter_num_lists.";
      return `Num-list entry '${id}' removed successfully.`;
    },
  }),
  defineTool({
    name: "review_routing_filter",

    title: "Test an AS path or prepare a routing filter in a new chain",
    annotations: DANGEROUS,
    description:
      "Test a numeric AS path expression, or create one rule matching route attributes, flags, BGP communities or prefixes in a new mcp-review- chain using the RouterOS filter wizard. Wizard changes configuration. Use action or rpki_verify and at least one match. Some options depend on the RouterOS version. Confirm the chain is unused and unreferenced first. Review the generated rule before use. No protocol attachments or raw rule input.",
    inputSchema: {
      request: reviewRequest,
    },
    async handler(a, ctx) {
      const r = a.request;
      if (r.operation === "test") {
        const cmd = new Cmd("/routing filter test-as-path-regexp")
          .set("regexp", r.regexp)
          .set("as-path", r.path.join(","));
        const raw = await executeMikrotikCommand(
          r.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: 5000 },
        );
        const failure = "Error: No usable expression result.";
        if (looksLikeError(raw) || !raw.trim()) return failure;
        if (!r.as_value) return raw.slice(0, 512);
        try {
          return JSON.stringify(
            z.object({ result: z.enum(["match", "no match"]) }).parse(JSON.parse(raw)),
          );
        } catch {
          return failure;
        }
      }
      const cmd = wizardCommand(r);
      if (typeof cmd === "string") return cmd;
      const count = new Cmd("/routing filter rule print count-only where").set("chain", r.chain);
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "0")
        return "Error: Chain already populated or unavailable.";
      if (r.suppress_hw_offload !== undefined || r.set_suppress_hw_offload !== undefined) {
        const probe = new Cmd("/routing filter filter-wizard")
          .bool("suppress-hw-offload", r.suppress_hw_offload)
          .bool("set-suppress-hw-offload", r.set_suppress_hw_offload);
        const parsed = await executeMikrotikCommand(
          new Cmd(":put [:parse").raw(`${quoted(probe.build())}]`).build(),
          ctx,
        );
        if (
          looksLikeError(parsed) ||
          !parsed.includes("/routing/filter/filter-wizard") ||
          (r.suppress_hw_offload !== undefined &&
            !/(?:wizard|;)suppress-hw-offload=/.test(parsed)) ||
          (r.set_suppress_hw_offload !== undefined && !parsed.includes("set-suppress-hw-offload="))
        )
          return "Error: RouterOS did not recognize the requested hardware offload options.";
      }
      let raw = await executeMikrotikCommand(
        r.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
      );
      if (r.as_value) {
        try {
          raw = z.object({ result: z.string() }).parse(JSON.parse(raw)).result;
        } catch {
          return "Error: Invalid wizard response. Inspect the chain before retrying.";
        }
      }
      if (raw.trim().startsWith("Error adding")) {
        if (r.set_bgp_large_communities || r.set_gw_check === "ping")
          return "Error: RouterOS rejected the generated rule. Check support for set-bgp-large-communities and set-gw-check=ping on this version. Inspect the chain before retrying.";
        return "Error: RouterOS rejected the generated rule. Inspect the chain before retrying.";
      }
      if (
        looksLikeError(raw.trim()) ||
        (await executeMikrotikCommand(count.build(), ctx)).trim() !== "1"
      )
        return "Error: Filter not confirmed. Inspect the chain before retrying.";
      const selector = new Cmd("find where").set("chain", r.chain);
      const read = new Cmd(":put [/routing filter rule get").raw(`[${selector.build()}] rule]`);
      const rule = (await executeMikrotikCommand(read.build(), ctx)).trim();
      if (!rule || looksLikeError(rule))
        return "Error: Could not read the generated rule. Inspect the chain before retrying.";
      if (r.as_value) {
        if (raw !== `Filter rule '${rule}' added`)
          return "Error: Wizard result does not match the stored rule. Inspect the chain before retrying.";
        return JSON.stringify({ result: raw, rule });
      }
      return `One rule present. Review before attaching the chain. Generated rule (untrusted text):\n${rule}`;
    },
  }),
];
