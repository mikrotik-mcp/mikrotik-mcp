/**
 * Firewall address-lists — `/ip firewall address-list`.
 *
 * Named groups of addresses referenced by firewall rules. Entries can be
 * static or dynamically populated (e.g. by rules with action=add-to-list).
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { listItemIds } from "./_resolve-rule-id";
import { executeRuleCreate, readCreatedRule } from "./_create-rule";
import {
  extractCreatedId,
  whereClause,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";

const group = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .describe("Unique temporary group marker stored as the exact comment");
const entry = z.object({
  list: z.string().trim().min(1),
  address: z.union([z.ipv4(), z.cidrv4()]),
});
const stable = z.string().regex(/^\*[\da-fA-F]+$/);
const entries = z.array(entry).min(1).max(32);
const cleanupTargets = z
  .array(
    z.union([
      entry.extend({ table: z.literal("address-list"), id: stable }),
      z.object({
        table: z.enum(["nat", "filter"]),
        id: stable,
        chain: z.string().min(1),
        action: z.string().min(1),
        dst_address_list: z.string().min(1),
      }),
    ]),
  )
  .min(1)
  .max(32);

export const addressListTools: ToolModule = [
  defineTool({
    name: "add_address_list_group",
    title: "Add grouped IPv4 address-list entries",
    annotations: WRITE,
    description:
      "Validate a temporary group before writing, then add entries in order. Not atomic. Stops at the first unconfirmed write and reports created IDs and unattempted entries. Reconcile before retrying.",
    inputSchema: { group, entries },
    async handler(a, ctx) {
      const batch = entries.parse(a.entries);
      if (new Set(batch.map((e) => JSON.stringify([e.list, e.address]))).size !== batch.length)
        return { isError: true, text: "Duplicate list/address pair. Nothing written." };
      const created = [];
      for (const [index, item] of batch.entries()) {
        const cmd = new Cmd("/ip firewall address-list add")
          .set("list", item.list)
          .set("address", item.address)
          .set("comment", a.group);
        let id;
        try {
          id = extractCreatedId(await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx));
        } catch {
          /* A transport failure may follow a successful write. */
        }
        if (!id)
          return {
            isError: true,
            text: JSON.stringify({
              error: "Stopped at unconfirmed write. Check before retrying.",
              partial: created.length > 0,
              created,
              unconfirmed: item,
              unattempted: batch.slice(index + 1),
            }),
          };
        created.push({ ...item, id, table: "address-list" });
      }
      return JSON.stringify({ group: a.group, created });
    },
  }),
  defineTool({
    name: "copy_firewall_rule",
    title: "Copy a firewall rule beside its source",
    annotations: WRITE,
    description:
      "Copy one IPv4 filter or NAT rule using copy-from. Select the stable source ID and placement. Optionally replace the destination list and label the copy for cleanup.",
    inputSchema: {
      table: z.enum(["filter", "nat"]),
      copy_from: stable,
      placement: z.enum(["before", "after"]),
      dst_address_list: z.string().min(1).optional(),
      group: group.optional(),
    },
    async handler(a, ctx) {
      const scope = a.table === "filter" ? "/ip firewall filter" : "/ip firewall nat";
      const ids = await listItemIds(scope, ctx);
      const source = ids.findIndex((id) => id.toLowerCase() === a.copy_from.toLowerCase());
      if (source < 0) return { isError: true, text: "Source not found. No copy created." };
      const before = ids[source + (a.placement === "after" ? 1 : 0)];
      const cmd = new Cmd(`${scope} add`)
        .set("copy-from", ids[source])
        .opt("dst-address-list", a.dst_address_list)
        .opt("comment", a.group);
      const out = await executeRuleCreate(scope, cmd, ctx, before);
      if (looksLikeError(out)) return { isError: true, text: `Failed to copy rule: ${out}` };
      return readCreatedRule(scope, out, "Firewall rule", ctx, before);
    },
  }),
  defineTool({
    name: "preview_address_list_cleanup",
    title: "Preview conditional cleanup of a temporary group",
    annotations: READ,
    description:
      "Check exact group comment, stable IDs and original match fields for address-list entries, filter and NAT rules. Report only matches as candidates. No removal.",
    inputSchema: { group, targets: cleanupTargets },
    async handler(a, ctx) {
      const matches = [],
        skipped = [];
      for (const item of cleanupTargets.parse(a.targets)) {
        const check = new Cmd(`/ip firewall ${item.table} print count-only where`)
          .set(".id", item.id)
          .set("comment", a.group);
        if (item.table === "address-list")
          check.set("list", item.list).set("address", item.address);
        else
          check
            .set("chain", item.chain)
            .set("action", item.action)
            .set("dst-address-list", item.dst_address_list);
        const count = (await executeMikrotikCommand(check.build(), ctx)).trim();
        if (count === "1") matches.push(item);
        else skipped.push({ ...item, reason: count === "0" ? "missing or changed" : "unverified" });
      }
      return JSON.stringify({ matches, skipped });
    },
  }),
  defineTool({
    name: "add_address_list_entry",
    title: "Add Firewall Address-List Entry",
    annotations: WRITE,
    description:
      "Adds an address or subnet to a named IPv4 firewall address-list (`/ip firewall address-list`) — " +
      "the mechanism for grouping IPs so firewall filter, NAT, and mangle rules can match them via " +
      "`src-address-list` or `dst-address-list`. Use this for static entries; dynamic entries are " +
      "auto-populated by firewall rules with `action=add-to-list`. Accepts a `timeout` (e.g. " +
      "`'1d00:00:00'`) to auto-expire the entry. Returns the created entry's details including its `.id`.",
    inputSchema: {
      list: z.string().describe("Address-list name"),
      address: z.string().describe("Address or subnet to add, e.g. '10.0.0.1' or '10.0.0.0/24'"),
      timeout: z.string().optional().describe("Auto-remove timeout, e.g. '1d00:00:00'"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding ${a.address} to address-list '${a.list}'`);
      const cmd = new Cmd("/ip firewall address-list add")
        .set("list", a.list)
        .set("address", a.address)
        .opt("timeout", a.timeout)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add address-list entry: ${result}`;

      const details = await executeMikrotikCommand(
        `/ip firewall address-list print detail where list=${quoted(a.list)} address=${quoted(a.address)}`,
        ctx,
      );
      return details.trim()
        ? `Address-list entry added successfully:\n\n${details}`
        : "Address-list entry added but unable to verify.";
    },
  }),

  defineTool({
    name: "list_address_lists",
    title: "List Firewall Address-List Entries",
    annotations: READ,
    description:
      "Lists all IPv4 firewall address-list entries (`/ip firewall address-list print`) with optional " +
      "filters — partial list name (`list_filter`), partial address match (`address_filter`), or " +
      "dynamic-only entries (`dynamic_only`). Use this to browse all lists and retrieve the `.id` " +
      "values needed by get_address_list_entry, remove_address_list_entry, enable_address_list_entry, " +
      "and disable_address_list_entry. Returns a formatted table of all matching entries.",
    inputSchema: {
      list_filter: z.string().optional().describe("Partial list-name match"),
      address_filter: z.string().optional().describe("Partial address match"),
      comment_filter: z.string().optional().describe("Partial comment match (regex/substring)"),
      dynamic_only: z.boolean().default(false).describe("Only show dynamically-added entries"),
      detail: z
        .boolean()
        .default(false)
        .describe("Return full detail output including comments and timeouts"),
      count_only: z
        .boolean()
        .default(false)
        .describe("Return only the matching entry count (`count-only`) — fast for large lists"),
    },
    async handler(a, ctx) {
      ctx.info("Listing address-list entries");
      const filters: string[] = [];
      if (a.list_filter) filters.push(`list~${quoted(a.list_filter)}`);
      if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);
      if (a.comment_filter) filters.push(`comment~${quoted(a.comment_filter)}`);
      if (a.dynamic_only) filters.push("dynamic=yes");
      if (a.count_only) {
        const cnt = await executeMikrotikCommand(
          `/ip firewall address-list print count-only${whereClause(filters)}`,
          ctx,
        );
        return `FIREWALL ADDRESS-LISTS COUNT: ${cnt.trim() || "0"}`;
      }
      const detail = a.detail ? " detail" : "";
      const result = await executeMikrotikCommand(
        `/ip firewall address-list print${detail}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No address-list entries found matching the criteria."
        : `FIREWALL ADDRESS-LISTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_address_list_entry",
    title: "Get Firewall Address-List Entry Detail",
    annotations: READ,
    description:
      "Returns full detail for a single IPv4 firewall address-list entry (`/ip firewall address-list " +
      "print detail`) by its `.id` (e.g. `'*1'`). Use this to inspect one entry precisely; to browse " +
      "all entries or find `.id` values use list_address_lists instead.",
    inputSchema: {
      entry_id: z.string().describe("Internal entry id, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting address-list entry ${a.entry_id}`);
      const result = await executeMikrotikCommand(
        `/ip firewall address-list print detail where .id=${quoted(a.entry_id)}`,
        ctx,
      );
      return isEmpty(result)
        ? `Address-list entry '${a.entry_id}' not found.`
        : `ADDRESS-LIST ENTRY DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_address_list_entry",
    title: "Remove Firewall Address-List Entry",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes an IPv4 firewall address-list entry (`/ip firewall address-list remove`) " +
      "by its `.id` (e.g. `'*1'`). Confirms the entry exists first (count-only check) and returns an " +
      "error if not found. To temporarily suspend an entry without deleting it use " +
      "disable_address_list_entry instead. The `entry_id` is the `.id` from list_address_lists output.",
    inputSchema: {
      entry_id: z.string().describe("Internal entry id, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing address-list entry ${a.entry_id}`);
      const count = await executeMikrotikCommand(
        `/ip firewall address-list print count-only where .id=${quoted(a.entry_id)}`,
        ctx,
      );
      if (count.trim() === "0") return `Address-list entry '${a.entry_id}' not found.`;

      const result = await executeMikrotikCommand(
        `/ip firewall address-list remove [find .id=${quoted(a.entry_id)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove address-list entry: ${result}`;
      return `Address-list entry '${a.entry_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_address_list_entry",
    title: "Enable Firewall Address-List Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-activates a disabled IPv4 firewall address-list entry (`/ip firewall address-list enable`) " +
      "by its `.id` (e.g. `'*1'`), making it visible again to firewall rules that reference the list. " +
      "Use this to restore an entry suspended with disable_address_list_entry without re-adding it. " +
      "To delete permanently use remove_address_list_entry. The `entry_id` is the `.id` from " +
      "list_address_lists output.",
    inputSchema: {
      entry_id: z.string().describe("Internal entry id, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Enabling address-list entry ${a.entry_id}`);
      const result = await executeMikrotikCommand(
        `/ip firewall address-list enable [find .id=${quoted(a.entry_id)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable address-list entry: ${result}`;
      return `Address-list entry '${a.entry_id}' enabled.`;
    },
  }),

  defineTool({
    name: "disable_address_list_entry",
    title: "Disable Firewall Address-List Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Suspends an IPv4 firewall address-list entry (`/ip firewall address-list disable`) by its `.id` " +
      "(e.g. `'*1'`), making firewall rules that reference the list ignore this address without removing " +
      "it. Use enable_address_list_entry to restore it, or remove_address_list_entry to delete it " +
      "permanently. The `entry_id` is the `.id` from list_address_lists output.",
    inputSchema: {
      entry_id: z.string().describe("Internal entry id, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Disabling address-list entry ${a.entry_id}`);
      const result = await executeMikrotikCommand(
        `/ip firewall address-list disable [find .id=${quoted(a.entry_id)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable address-list entry: ${result}`;
      return `Address-list entry '${a.entry_id}' disabled.`;
    },
  }),
];
