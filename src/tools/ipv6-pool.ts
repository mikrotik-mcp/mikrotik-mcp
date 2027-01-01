/** IPv6 address/prefix pools — `/ipv6 pool`. */
import { inspectArguments } from "./_checked-write";
import { addressLiteral, namedReferenceCondition, resolveSingleRowId } from "./_row-operation";
import { bridgePrintInput, printInventory, nativeFlag } from "./_terse";
import { printWithRowIds, isRouterOS6Or7172, routerOSVersion } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  extractCreatedId,
  readBackUnavailable,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";

const menu = "/ipv6 pool";
const parentError =
  "Error: This RouterOS version lacks IPv6 pool delegation from a parent. Use a static prefix.";
const name = z.string().refine((v) => v.trim().length > 0, "Expected a non-empty pool name.");
const addressLists = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe(
    "Comma-separated IPv6 firewall address lists. Requires support for address-lists (7.26).",
  );
async function supportsLists(op: "add" | "set", ctx: ToolContext) {
  return (await inspectArguments(`/ipv6/pool/${op}`, ctx))?.has("address-lists");
}

function lengthError(prefix?: string, length?: number) {
  if (prefix && length !== undefined && length < Number(prefix.split("/")[1]))
    return "Error: prefix_length must be at least the supplied prefix length.";
}

async function poolResult(
  id: string,
  expectedName: string,
  action: "created" | "updated",
  ctx: ToolContext,
  input: { prefix_length?: number; from_pool?: string },
) {
  const read = new Cmd("/ipv6 pool print detail show-ids where")
    .set(".id", id)
    .raw("and")
    .set("name", expectedName);
  if (input.prefix_length !== undefined) read.raw("and").set("prefix-length", input.prefix_length);
  if (input.from_pool) read.raw("and").set("from-pool", input.from_pool);
  const details = await executeMikrotikCommand(await printWithRowIds(read.build(), ctx), ctx).catch(
    () => "",
  );
  return readBackUnavailable(details) || details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1] !== id
    ? `Error: IPv6 pool ${id} ${action} but read-back unverified. Inspect the pool before retrying.`
    : `IPv6 pool ${action} successfully (.id=${id}):\n\n${details}`;
}

export const ipv6PoolTools: ToolModule = [
  defineTool({
    name: "create_ipv6_pool",
    title: "Create IPv6 Prefix Pool",
    annotations: WRITE,
    description:
      "Creates an IPv6 prefix pool (`/ipv6 pool`) — defines a large address block " +
      "from which smaller per-client prefix delegations are carved, typically used with " +
      "DHCPv6 prefix delegation (PD). " +
      "For IPv4 address pools use `create_ip_pool`. " +
      "Use `prefix` for a static block (e.g. `2001:db8::/48`) or `from_pool` to acquire it dynamically. " +
      "`prefix_length` is the size of each carved delegation (e.g. 64) and must be " +
      "equal to or longer than the pool prefix length. When both prefix and from_pool are supplied, prefix requests a specific parent allocation. " +
      "Returns the saved pool. A pending upstream pool can leave it inactive. Check actual-prefix before assigning clients.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name,
      from_pool: z.string().trim().min(1).optional(),
      prefix: z.cidrv6().optional().describe("Overall block, e.g. '2001:db8::/48'"),
      address_lists: addressLists,
      prefix_length: z
        .number()
        .int()
        .min(1)
        .max(128)
        .describe("Size of each carved delegation, e.g. 64"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if ((!a.prefix || a.prefix === "::/0") && !a.from_pool)
        return "Error: Specify prefix or from_pool to create an IPv6 pool.";
      const error = lengthError(a.prefix, a.prefix_length);
      if (error) return error;
      if (a.from_pool && isRouterOS6Or7172(await routerOSVersion(ctx.device))) return parentError;
      if (a.address_lists && !(await supportsLists("add", ctx)))
        return "Error: Cannot verify IPv6 pool address-lists support on this router.";
      ctx.info(`Creating IPv6 pool: name=${a.name}`);
      const builder = new Cmd("/ipv6 pool add")
        .set("name", a.name)
        .opt("prefix", a.prefix)
        .opt("from-pool", a.from_pool)
        .set("prefix-length", a.prefix_length)
        .opt("address-lists", a.address_lists)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/ipv6 pool", builder, ctx, a);
      const cmd = builder.build();

      const result = await executeMikrotikCommand(`:put [${cmd}]`, ctx);
      if (looksLikeError(result)) return `Failed to create IPv6 pool: ${result}`;
      const id = extractCreatedId(result);
      if (!id) return "Error: IPv6 pool creation unverified. Inspect pools before retrying.";
      return poolResult(id, a.name, "created", ctx, a);
    },
  }),

  defineTool({
    name: "list_ipv6_pools",
    title: "List IPv6 Prefix Pools",
    annotations: READ,
    description:
      "Choose brief, detail, terse or value-list. Use exact_name for equality. " +
      "Lists IPv6 prefix pools (`/ipv6 pool print`) — returns all defined pools, " +
      "optionally filtered by name or prefix substring. " +
      "For full detail on a single pool use `get_ipv6_pool`. " +
      "To see which prefixes have already been delegated from a pool use `list_ipv6_pool_used`. " +
      "For IPv4 address pools use `list_ip_pools`. " +
      "Returns pool names, prefixes, prefix-lengths, and comments.",
    inputSchema: {
      print_mode: bridgePrintInput.print_mode,
      show_ids: bridgePrintInput.show_ids,
      exact_name: z.string().min(1).optional(),
      from_pool: z
        .string()
        .min(1)
        .optional()
        .describe("Exact upstream pool name, including pending parents."),
      prefix_length: z.number().int().min(1).max(128).optional(),
      exact_prefix: z.cidrv6().optional().describe("Configured prefix. Omit prefix_filter."),
      actual_prefix: z.cidrv6().optional().describe("Effective prefix acquired from the parent."),
      dynamic: nativeFlag,
      inactive: nativeFlag,
      name_filter: z.string().optional(),
      prefix_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPv6 pools");
      if (a.exact_name && a.name_filter) return "Error: Choose exact_name or name_filter.";
      const filters: string[] = [];
      if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.prefix_filter) filters.push(`prefix~${quoted(a.prefix_filter)}`);

      if (a.exact_prefix && a.prefix_filter) return "Error: Choose exact_prefix or prefix_filter.";
      if (a.exact_prefix) filters.push(`prefix=${addressLiteral(a.exact_prefix)}`);
      const version = await routerOSVersion(ctx.device);
      if (
        (a.actual_prefix || a.from_pool || a.inactive !== undefined) &&
        isRouterOS6Or7172(version)
      )
        return "Error: This RouterOS version lacks actual_prefix, from_pool and inactive. Use exact_prefix for the configured prefix.";
      if (a.actual_prefix) filters.push(`actual-prefix=${addressLiteral(a.actual_prefix)}`);
      if (a.from_pool) filters.push(`from-pool=${quoted(a.from_pool)}`);
      if (a.prefix_length !== undefined) filters.push(`prefix-length=${a.prefix_length}`);
      for (const key of ["dynamic", "inactive"] as const) {
        const value = a[key];
        if (value !== undefined)
          filters.push(
            typeof value === "boolean"
              ? new Cmd("").switch(key, value).build().trim()
              : `${key}=${value}`,
          );
      }
      // The narrow v6 table clips even short pool names.
      return printInventory(
        menu,
        filters,
        version?.major === 6 && !a.print_mode ? { ...a, print_mode: "detail" } : a,
        ctx,
      );
    },
  }),

  defineTool({
    name: "get_ipv6_pool",
    title: "Get IPv6 Pool Details",
    annotations: READ,
    description:
      "Fetches full detail of a single IPv6 prefix pool (`/ipv6 pool print detail`) " +
      "identified by name — use when you need all fields for one pool rather than a summary list. " +
      "For scanning all pools use `list_ipv6_pools`. " +
      "To check active delegations handed out from a pool use `list_ipv6_pool_used`. " +
      "Returns the pool's prefix, prefix-length, comment, and all configuration fields.",
    inputSchema: { name },
    async handler(a, ctx) {
      ctx.info(`Getting IPv6 pool details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ipv6 pool print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Unable to read the IPv6 pool.";
      return isEmpty(result)
        ? `IPv6 pool '${a.name}' not found.`
        : `IPV6 POOL DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_ipv6_pool_used",
    title: "List IPv6 Pool Delegated Prefixes",
    annotations: READ,
    description:
      "Choose brief, detail, terse or value-list. RouterOS does not display allocation IDs. " +
      "Lists actively delegated prefixes from IPv6 pools (`/ipv6 pool used print`) — " +
      "shows which sub-prefixes have been handed out (e.g. via DHCPv6 prefix delegation) " +
      "and to which clients. This is the runtime usage view, not the pool definitions. " +
      "For the pool configuration itself use `list_ipv6_pools` or `get_ipv6_pool`. " +
      "Filter by pool, delegated prefix, exact owner or allocation info. " +
      "Returns delegated prefix entries with pool name, prefix, and binding information.",
    inputSchema: {
      print_mode: bridgePrintInput.print_mode,
      exact_info: z.string().min(1).optional().describe("Exact allocation info. Omit info_filter."),
      pool_name: z.string().min(1).optional().describe("Exact pool name."),
      exact_prefix: z.cidrv6().optional().describe("Exact delegated prefix. Omit prefix_filter."),
      pool_filter: z.string().optional().describe("Partial pool-name match"),
      prefix_filter: z
        .string()
        .optional()
        .describe("RouterOS pattern for the assigned IPv6 prefix."),
      owner_filter: z
        .string()
        .min(1)
        .optional()
        .describe("Exact case-sensitive owner, e.g. Address."),
      info_filter: z
        .string()
        .optional()
        .describe("RouterOS pattern for allocation info, e.g. an interface name."),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPv6 pool usage");
      if (a.exact_info && a.info_filter) return "Error: Choose exact_info or info_filter.";
      const filters: string[] = [];
      if (a.pool_name)
        filters.push(
          namedReferenceCondition(
            "/ipv6 pool",
            "pool",
            a.pool_name,
            isRouterOS6Or7172(await routerOSVersion(ctx.device)),
          ),
        );
      if (a.exact_info) filters.push(`info=${quoted(a.exact_info)}`);
      if (a.pool_name && a.pool_filter) return "Error: Choose pool_name or pool_filter.";
      if (a.exact_prefix && a.prefix_filter) return "Error: Choose exact_prefix or prefix_filter.";
      if (a.exact_prefix) filters.push(`prefix=${addressLiteral(a.exact_prefix)}`);
      if (a.pool_filter) filters.push(`pool~${quoted(a.pool_filter)}`);

      if (a.prefix_filter) filters.push(`prefix~${quoted(a.prefix_filter)}`);
      if (a.owner_filter) filters.push(`owner=${quoted(a.owner_filter)}`);
      if (a.info_filter) filters.push(`info~${quoted(a.info_filter)}`);
      return printInventory("/ipv6 pool used", filters, a, ctx);
    },
  }),

  defineTool({
    name: "update_ipv6_pool",
    title: "Update IPv6 Prefix Pool",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing IPv6 prefix pool (`/ipv6 pool set`) — modifies the pool's " +
      "name, prefix block, delegation size, or comment. " +
      "Use `list_ipv6_pools` to find the current pool `name` before updating. " +
      'Pass comment="" to clear the comment. ' +
      "Returns the updated pool's full detail after the change.",
    inputSchema: {
      unset: z
        .array(z.enum(["comment", "prefix", "from-pool", "from_pool"]))
        .optional()
        .describe(
          "Clear a preferred prefix to use the parent pool, detach the parent with a valid static prefix, or clear the comment.",
        ),
      name,
      new_name: name.optional(),
      from_pool: z.string().trim().min(1).optional(),
      prefix: z.cidrv6().optional(),
      address_lists: addressLists,
      prefix_length: z.number().int().min(1).max(128).optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating IPv6 pool: name=${a.name}`);
      const clear: string[] = a.unset?.map((k: string) => k.replaceAll("_", "-")) ?? [];
      if (
        new Set(clear).size !== clear.length ||
        clear.some((k) => a[k.replaceAll("-", "_") as keyof typeof a] !== undefined)
      )
        return "Error: Do not repeat a field or both set and clear it.";
      const error = lengthError(a.prefix, a.prefix_length);
      if (error) return error;
      if (
        (a.from_pool || clear.includes("from-pool") || clear.includes("prefix")) &&
        isRouterOS6Or7172(await routerOSVersion(ctx.device))
      )
        return parentError;
      const cmd = new Cmd("/ipv6 pool set")
        .opt("name", a.new_name)
        .opt("prefix", clear.includes("prefix") ? "::/0" : a.prefix)
        .opt("prefix-length", a.prefix_length)
        .opt("from-pool", a.from_pool)
        .opt("address-lists", a.address_lists)
        .opt("comment", clear.includes("comment") ? "" : a.comment);
      if (clear.includes("from-pool")) cmd.set("from-pool", "");
      if (cmd.build() === "/ipv6 pool set") return "No updates specified.";
      if (a.address_lists && !(await supportsLists("set", ctx)))
        return "Error: Cannot verify IPv6 pool address-lists support on this router.";
      const id = await resolveSingleRowId(menu, "name", a.name, undefined, ctx);
      if (!id) return "Error: IPv6 pool not found or name ambiguous.";
      cmd.set("numbers", id);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update IPv6 pool: ${result}`;
      return poolResult(id, a.new_name ?? a.name, "updated", ctx, a);
    },
  }),

  defineTool({
    name: "remove_ipv6_pool",
    title: "Remove IPv6 Prefix Pool",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes an IPv6 prefix pool (`/ipv6 pool remove`) by name. " +
      "Resolves one stable ID before removal and verifies that the row is gone. " +
      "Active delegations visible via `list_ipv6_pool_used` may be disrupted. " +
      "Use `list_ipv6_pools` to confirm the exact pool name before removing. " +
      "Returns a success confirmation or an error message if the pool does not exist.",
    inputSchema: { name },
    async handler(a, ctx) {
      ctx.info(`Removing IPv6 pool: name=${a.name}`);
      const id = await resolveSingleRowId(menu, "name", a.name, undefined, ctx);
      if (!id) return "Error: IPv6 pool not found or name ambiguous.";
      const cmd = new Cmd("/ipv6 pool remove").set("numbers", id);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to remove IPv6 pool: ${result}`;
      const check = new Cmd("/ipv6 pool print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: IPv6 pool removal unverified. Inspect the pool before retrying.";
      return `IPv6 pool '${a.name}' removed successfully.`;
    },
  }),
];
