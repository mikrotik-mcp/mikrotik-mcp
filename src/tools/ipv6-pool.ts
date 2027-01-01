/** IPv6 address/prefix pools — `/ipv6 pool`. */
import { inspectArguments } from "./_checked-write";
import { hostOrNetwork } from "../core/schema";
import {
  addressLiteral,
  canonicalAddress,
  referenceCondition,
  listCondition,
  namedReferenceCondition,
  resolveSingleRowId,
} from "./_row-operation";
import { bridgePrintInput, printInventory, nativeFlag } from "./_terse";
import {
  isRouterOS7172,
  printWithRowIds,
  isRouterOS6Or7172,
  routerOSVersion,
} from "../core/routeros-v6";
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
const network = hostOrNetwork(6);
export const poolPrefix = z
  .cidrv6()
  .refine((value) => network.safeParse(value).success, "Use a network prefix with zero host bits.");
export const poolLists = z
  .string()
  .refine(
    (value) => value === "" || value.split(",").every((item) => item.trim().length > 0),
    "Use comma-separated list names without empty entries.",
  );
const addressLists = poolLists
  .optional()
  .describe(
    "Comma-separated IPv6 firewall address lists. Use an empty string to clear on supported routers (7.26).",
  );

/** An automatic delegation has no configured prefix. Its assigned block is in actual-prefix. */
export function poolPrefixCondition(value: string, operator: "=" | "!=" = "=") {
  return canonicalAddress(value) === "::/0"
    ? referenceCondition("prefix", "", operator)
    : `prefix${operator}${addressLiteral(value)}`;
}

/** Preserve the allocation settings when older firmware would reset them both to zero. */
export async function ipv6PoolReset(
  device?: string,
): Promise<{ required: string[]; warning: string; unsupported?: boolean }> {
  const version = await routerOSVersion(device);
  if (version?.major === 6)
    return {
      required: [],
      warning: "RouterOS 6 has no IPv6 pool reset. Use update_ipv6_pool.",
      unsupported: true,
    };
  if (isRouterOS7172(version))
    return {
      required: ["name", "prefix", "prefix-length"],
      warning:
        "Repeat name, prefix and prefix-length. Omitting allocation fields on 7.17.2 can reset the pool to ::/0 with a zero delegation length.",
    };
  return {
    required: ["name"],
    warning:
      "Repeat the pool name. Omitted prefix and from-pool can persist. Use prefix=::/0 to request any parent allocation or an empty from-pool with a static prefix to detach. Repeat prefix-length to avoid a default of 64. Omitted address lists and comments can be cleared.",
  };
}

/** Verify the stored configuration independently of a pending upstream allocation. */
export function matchPoolFields(read: Cmd, fields: Record<string, unknown>) {
  const prefix = fields.prefix,
    parent = fields["from-pool"],
    lists = fields["address-lists"];
  if (fields["prefix-length"] !== undefined)
    read.raw("and").set("prefix-length", Number(fields["prefix-length"]));
  if (typeof parent === "string") {
    if (parent) read.raw("and").set("from-pool", parent);
    else read.raw("and").raw(referenceCondition("from-pool", ""));
  }
  if (typeof prefix === "string") read.raw("and").raw(poolPrefixCondition(prefix));
  if (typeof lists === "string") read.raw("and").raw(listCondition("address-lists", lists));
  if (typeof fields.comment === "string")
    read.raw("and").raw(referenceCondition("comment", fields.comment));
  return read;
}

async function supportsLists(op: "add" | "set", ctx: ToolContext) {
  return (await inspectArguments(`/ipv6/pool/${op}`, ctx))?.has("address-lists");
}

/** A client delegation must fit within its source block. */
export function poolLengthError(prefix?: string, length?: number) {
  if (prefix && length !== undefined && length < Number(prefix.split("/")[1]))
    return "Error: prefix_length must be at least the supplied prefix length.";
}

async function poolResult(
  id: string,
  expectedName: string,
  action: "created" | "updated",
  ctx: ToolContext,
  input: {
    prefix_length?: number;
    from_pool?: string;
    prefix?: string;
    address_lists?: string;
    comment?: string;
  },
) {
  const read = new Cmd("/ipv6 pool print detail show-ids where")
    .set(".id", id)
    .raw("and")
    .set("name", expectedName);
  matchPoolFields(read, {
    "prefix-length": input.prefix_length,
    "from-pool": input.from_pool,
    prefix: input.prefix,
    "address-lists": input.address_lists,
    comment: input.comment,
  });
  const details = await executeMikrotikCommand(await printWithRowIds(read.build(), ctx), ctx).catch(
    () => "",
  );
  return readBackUnavailable(details) ||
    details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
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
      "Copies can inherit prefix_length and the parent. Replace a static source prefix to avoid overlapping pools. " +
      "Returns the saved pool. A pending upstream pool can leave it inactive. Check actual-prefix before assigning clients.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name,
      from_pool: z
        .union([z.literal(""), z.string().trim().min(1)])
        .optional()
        .describe(
          "Parent pool name. To detach a copy, supply an empty string and a static prefix.",
        ),
      prefix: poolPrefix.optional().describe("Overall block, e.g. '2001:db8::/48'"),
      address_lists: addressLists,
      prefix_length: z
        .number()
        .int()
        .min(1)
        .max(128)
        .optional()
        .describe("Size of each delegation, e.g. 64. Required unless inherited with copy_from."),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (!a.copy_from && a.prefix_length === undefined)
        return "Error: Supply prefix_length for a new pool.";
      if (!a.copy_from && (!a.prefix || canonicalAddress(a.prefix) === "::/0") && !a.from_pool)
        return "Error: Specify prefix or from_pool to create an IPv6 pool.";
      const error = poolLengthError(a.prefix, a.prefix_length);
      if (error) return error;
      if (a.from_pool === "" && (!a.copy_from || !a.prefix || a.prefix.endsWith("/0")))
        return "Error: Use an empty from_pool only with copy_from and a static prefix.";
      if (
        (a.from_pool !== undefined || a.prefix?.endsWith("/0")) &&
        isRouterOS6Or7172(await routerOSVersion(ctx.device))
      )
        return parentError;
      if (a.address_lists !== undefined && !(await supportsLists("add", ctx)))
        return "Error: Cannot verify IPv6 pool address-lists support on this router.";
      ctx.info(`Creating IPv6 pool: name=${a.name}`);
      const builder = new Cmd("/ipv6 pool add")
        .set("name", a.name)
        .opt("prefix", a.prefix)
        .opt("from-pool", a.from_pool)
        .opt("prefix-length", a.prefix_length)
        .opt("comment", a.comment);
      if (a.from_pool === "") builder.set("from-pool", "");
      if (a.address_lists !== undefined) builder.set("address-lists", a.address_lists);
      if (a.copy_from)
        return addVerifiedRow(menu, builder, ctx, a, async (id) => {
          const result = await poolResult(id, a.name, "created", ctx, a);
          return result.startsWith("Error:") ? result : undefined;
        });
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
      const version = await routerOSVersion(ctx.device);
      if (a.exact_prefix)
        filters.push(
          isRouterOS6Or7172(version)
            ? `prefix=${addressLiteral(a.exact_prefix)}`
            : poolPrefixCondition(a.exact_prefix),
        );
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
        .array(
          z.enum(["comment", "prefix", "from-pool", "from_pool", "address-lists", "address_lists"]),
        )
        .optional()
        .describe(
          "Clear a preferred prefix to use the parent pool, detach the parent with a valid static prefix, or clear the address lists or comment.",
        ),
      name,
      new_name: name.optional(),
      from_pool: z.string().trim().min(1).optional(),
      prefix: poolPrefix.optional(),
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
      const error = poolLengthError(a.prefix, a.prefix_length);
      if (error) return error;
      if (
        (a.from_pool ||
          a.prefix?.endsWith("/0") ||
          clear.includes("from-pool") ||
          clear.includes("prefix")) &&
        isRouterOS6Or7172(await routerOSVersion(ctx.device))
      )
        return parentError;
      const values = {
        ...a,
        prefix: clear.includes("prefix") ? "::/0" : a.prefix,
        from_pool: clear.includes("from-pool") ? "" : a.from_pool,
        address_lists: clear.includes("address-lists") ? "" : a.address_lists,
        comment: clear.includes("comment") ? "" : a.comment,
      };
      const cmd = new Cmd("/ipv6 pool set")
        .opt("name", a.new_name)
        .opt("prefix", values.prefix)
        .opt("prefix-length", a.prefix_length)
        .opt("comment", values.comment);
      if (values.address_lists !== undefined) cmd.set("address-lists", values.address_lists);
      if (values.from_pool !== undefined) cmd.set("from-pool", values.from_pool);

      if (cmd.build() === "/ipv6 pool set") return "No updates specified.";
      if (values.address_lists !== undefined && !(await supportsLists("set", ctx)))
        return "Error: Cannot verify IPv6 pool address-lists support on this router.";
      const id = await resolveSingleRowId(menu, "name", a.name, undefined, ctx);
      if (!id) return "Error: IPv6 pool not found or name ambiguous.";
      cmd.set("numbers", id);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update IPv6 pool: ${result}`;
      return poolResult(id, a.new_name ?? a.name, "updated", ctx, values);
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
