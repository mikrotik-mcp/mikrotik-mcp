/** IP address pools — `/ip pool`. */
import {
  nextPoolError,
  resolveNextPool,
  namedReferenceCondition,
  resolveSingleRowId,
} from "./_row-operation";
import { bridgePrintInput, printInventory } from "./_terse";
import { printWithRowIds, isRouterOS6Or7172, routerOSVersion } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import { addressInterval } from "../core/address-interval";
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  extractCreatedId,
  readBackUnavailable,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";

const poolCount = z
  .number()
  .int()
  .min(0)
  .max(2 ** 32)
  .optional();

async function poolResult(
  id: string,
  name: string,
  action: "created" | "updated",
  ctx: ToolContext,
  next?: string,
) {
  const read = new Cmd("/ip pool print detail show-ids where")
    .set(".id", id)
    .raw("and")
    .set("name", name);
  if (next) {
    read.raw("and");
    if (next === "none") read.switch("next-pool", false);
    else if (isRouterOS6Or7172(await routerOSVersion(ctx.device)))
      read.raw(namedReferenceCondition("/ip pool", "next-pool", next, true));
    else read.set("next-pool", next);
  }
  const details = await executeMikrotikCommand(await printWithRowIds(read.build(), ctx), ctx).catch(
    () => "",
  );
  return readBackUnavailable(details) ||
    details.trim().split(/\s+/, 1)[0]?.toUpperCase() !== id.toUpperCase()
    ? `Error: IP pool ${id} ${action} but read-back unverified. Inspect the pool before retrying.`
    : `IP pool ${action} successfully (.id=${id}):\n\n${details}`;
}

export async function createPool(
  a: { name: string; ranges: string; copy_from?: string; next_pool?: string; comment?: string },
  ctx: ToolContext,
) {
  const next = a.next_pool === undefined ? undefined : await resolveNextPool(ctx, a.next_pool);
  if (a.next_pool !== undefined && !next) return nextPoolError;
  const builder = new Cmd("/ip pool add")
    .set("name", a.name)
    .set("ranges", a.ranges)
    .opt("next-pool", next)
    .opt("comment", a.comment);
  if (a.copy_from) return addVerifiedRow("/ip pool", builder, ctx, a);
  const result = await executeMikrotikCommand(`:put [${builder.build()}]`, ctx);
  if (looksLikeError(result)) return `Failed to create IP pool: ${result}`;
  const id = extractCreatedId(result);
  return id
    ? poolResult(id, a.name, "created", ctx, next)
    : "Error: IP pool creation unconfirmed. Inspect the list before retrying.";
}

export const ipPoolTools: ToolModule = [
  defineTool({
    name: "create_ip_pool",
    title: "Create IP Pool",
    annotations: WRITE,
    description:
      "Creates a named IPv4 address pool (`/ip pool`) — a set of IP ranges that DHCP servers" +
      " (via `address-pool`) and PPP/tunnel interfaces draw leases from. For full DHCP server" +
      " provisioning use `create_dhcp_server`. Ranges use hyphen notation" +
      " e.g. `192.168.1.1-192.168.1.100`; multiple ranges are comma-separated." +
      " Optionally chains to another pool via `next_pool` when this pool is exhausted." +
      " Returns the created pool's detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string(),
      ranges: z
        .string()
        .describe(
          'Hyphen-separated range(s) e.g. "192.168.1.1-192.168.1.100". Multiple ranges comma-separated: "10.0.0.1-10.0.0.50,10.0.0.100-10.0.0.120"',
        ),
      next_pool: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      return createPool(a, ctx);
    },
  }),

  defineTool({
    name: "list_ip_pools",
    title: "List IP Pools",
    annotations: READ,
    description:
      "Choose brief, detail, terse or value-list. Use exact_name for equality. " +
      "Lists all configured IPv4 address pools (`/ip pool print`) — the named range sets" +
      " used by DHCP and PPP/tunnel services as address sources. Supports substring filtering" +
      " by name or ranges. Set `include_used=true` to append a used-address count per pool" +
      " (counted by pool ID on the router). For the full" +
      " per-lease allocation detail (with MAC and lease owner) use `list_ip_pool_used`." +
      " Returns all matching pool entries.",
    inputSchema: {
      print_mode: bridgePrintInput.print_mode,
      show_ids: bridgePrintInput.show_ids,
      exact_name: z.string().min(1).optional(),
      next_pool: z.string().min(1).optional().describe("Exact name of the next pool."),
      exact_ranges: z
        .string()
        .min(1)
        .optional()
        .describe("RouterOS ranges equality. Omit ranges_filter."),
      available: poolCount,
      total: poolCount,
      used: poolCount,
      name_filter: z.string().optional(),
      ranges_filter: z.string().optional(),
      include_used: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing IP pools with filters: name=${a.name_filter}, ranges=${a.ranges_filter}`);
      if (a.exact_name && a.name_filter) return "Error: Choose exact_name or name_filter.";
      const filters: string[] = [];
      if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.ranges_filter) filters.push(`ranges~${quoted(a.ranges_filter)}`);
      if (a.exact_ranges && a.ranges_filter) return "Error: Choose exact_ranges or ranges_filter.";
      if (a.exact_ranges) filters.push(`ranges=${quoted(a.exact_ranges)}`);
      const legacy = isRouterOS6Or7172(await routerOSVersion(ctx.device));
      if (a.next_pool)
        filters.push(namedReferenceCondition("/ip pool", "next-pool", a.next_pool, legacy));
      for (const field of ["available", "total", "used"] as const) {
        if (a[field] === undefined) continue;
        if (legacy)
          return `Error: This RouterOS version lacks the ${field} filter. Use include_used for allocation counts.`;
        filters.push(`${field}=${a[field]}`);
      }
      if (!a.include_used) return printInventory("/ip pool", filters, a, ctx);
      if ((a.print_mode && a.print_mode !== "detail") || a.show_ids === false)
        return "Error: include_used requires detail with IDs. Omit include_used for other layouts.";
      const where = whereClause(filters);
      const print = await printWithRowIds("/ip pool print detail show-ids from=$id", ctx);
      const usage = legacy ? '([:tostr $"pool"]=[/ip pool get $id name])' : "pool=$id";
      const cmd = new Cmd(
        `:foreach id in=[/ip pool find${where}] do={ ${print}; :put ("      used-addresses=" . [:len [/ip pool used find where ${usage}]]) }`,
      );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: IP pool listing failed.";
      if (isEmpty(result)) return "No IP pools found matching the criteria.";
      return `IP POOLS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ip_pool",
    title: "Get IP Pool Details",
    annotations: READ,
    description:
      "Fetches full detail for a single named IPv4 pool (`/ip pool print detail`) including" +
      " its ranges, next-pool chain, comment, and currently used-address count" +
      " (`/ip pool used print count-only`). Takes the pool `name` (not an `.id`)." +
      " For a summary listing of all pools use `list_ip_pools`; for the individual" +
      " allocated addresses with MAC and lease-owner info use `list_ip_pool_used`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting IP pool details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip pool print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Unable to read the pool.";
      if (isEmpty(result)) return `IP pool '${a.name}' not found.`;

      const usedCount = await executeMikrotikCommand(
        `/ip pool used print count-only where ${namedReferenceCondition("/ip pool", "pool", a.name, isRouterOS6Or7172(await routerOSVersion(ctx.device)))}`,
        ctx,
      );
      if (/^\d+$/.test(usedCount.trim())) {
        return `IP POOL DETAILS:\n\n${result}\n      used-addresses=${usedCount.trim()}`;
      }
      return `IP POOL DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ip_pool",
    title: "Update IP Pool",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 pool (`/ip pool set`) — rename it, replace its full ranges" +
      " string, update the next-pool chain reference, or set a comment. Omit a field to leave" +
      ' it unchanged; pass `""` (empty string) for `next_pool` to clear the chained-pool' +
      " reference. Ranges use hyphen notation e.g. `192.168.1.1-192.168.1.100`, multiple" +
      " ranges comma-separated: `10.0.0.1-10.0.0.50,10.0.0.100-10.0.0.120`. To append ranges" +
      " without knowing the current set use `expand_ip_pool`. Returns the updated pool detail.",
    inputSchema: {
      unset: z
        .array(z.enum(["comment", "next_pool", "next-pool"]))
        .optional()
        .describe("Clear a comment or reset next-pool to none."),
      name: z.string(),
      new_name: z.string().min(1).optional(),
      ranges: z
        .string()
        .min(1)
        .optional()
        .describe(
          'Hyphen-separated range(s) e.g. "192.168.1.1-192.168.1.100". Multiple ranges comma-separated: "10.0.0.1-10.0.0.50,10.0.0.100-10.0.0.120"',
        ),
      next_pool: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const unset = new Set(a.unset?.map((k: string) => k.replaceAll("_", "-")));
      if (
        (unset.has("comment") && a.comment !== undefined) ||
        (unset.has("next-pool") && a.next_pool !== undefined)
      )
        return "Error: Do not set and clear the same property.";
      if (
        [a.new_name, a.ranges, a.next_pool, a.comment].every((v) => v === undefined) &&
        !unset.size
      )
        return "No updates specified.";
      const id = await resolveSingleRowId("/ip pool", "name", a.name, undefined, ctx);
      if (!id) return "Error: IP pool missing or ambiguous. No changes made.";
      const requested = unset.has("next-pool") ? "none" : a.next_pool;
      const next = requested === undefined ? undefined : await resolveNextPool(ctx, requested);
      if (requested !== undefined && !next) return nextPoolError;
      if (next === id) return "Error: A pool cannot point to itself.";
      const cmd = new Cmd("/ip pool set")
        .set("numbers", id)
        .opt("name", a.new_name)
        .opt("ranges", a.ranges)
        .opt("next-pool", next)
        .opt("comment", unset.has("comment") ? "" : a.comment);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update IP pool: ${result}`;
      return poolResult(id, a.new_name ?? a.name, "updated", ctx, next);
    },
  }),

  defineTool({
    name: "remove_ip_pool",
    title: "Remove IP Pool",
    annotations: DESTRUCTIVE,
    description:
      "Deletes a named IPv4 pool (`/ip pool remove`). Before removing, pre-checks that no" +
      " addresses are currently allocated from it (`/ip pool used print count-only`) and that" +
      " no DHCP server or chained pool references it. Returns an error" +
      " describing the blocker instead of deleting. To inspect active allocations first call" +
      " `list_ip_pool_used`; to see which DHCP servers reference the pool use `list_dhcp_servers`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IP pool: name=${a.name}`);
      const id = await resolveSingleRowId("/ip pool", "name", a.name, undefined, ctx);
      if (!id) return `IP pool '${a.name}' not found or ambiguous. No changes made.`;
      const legacy = isRouterOS6Or7172(await routerOSVersion(ctx.device));
      for (const [menu, key, reason] of [
        ["/ip pool used", "pool", "addresses are currently in use"],
        ["/ip dhcp-server", "address-pool", "DHCP server(s) reference it"],
        ["/ip pool", "next-pool", "other pool(s) reference it as next-pool"],
      ] as const) {
        const check = new Cmd(`${menu} print count-only where`);
        if (legacy) check.raw(namedReferenceCondition("/ip pool", key, id, true));
        else check.set(key, id);
        const count = (await executeMikrotikCommand(check.build(), ctx)).trim();
        if (!/^\d+$/.test(count))
          return "Error: Pool usage could not be verified. No changes made.";
        if (count !== "0") return `Cannot remove IP pool '${a.name}': ${count} ${reason}.`;
      }
      const result = await executeMikrotikCommand(
        new Cmd("/ip pool remove").set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IP pool: ${result}`;
      const check = new Cmd("/ip pool print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Pool removal unconfirmed. Check the pool before retrying.";
      return `IP pool '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "list_ip_pool_used",
    title: "List IP Pool Allocated Addresses",
    annotations: READ,
    description:
      "Choose brief, detail, terse or value-list. RouterOS does not display allocation IDs. " +
      "Lists currently allocated (in-use) addresses from IPv4 pools (`/ip pool used print`)," +
      " showing pool name, IP address, service owner and info (DHCP MAC or PPP username)." +
      " Filter by exact pool and owner, address, DHCP MAC or info." +
      " Use to diagnose address exhaustion or find which client holds a specific IP." +
      " For pool configuration (ranges, next-pool) use `list_ip_pools` or `get_ip_pool`.",
    inputSchema: {
      print_mode: bridgePrintInput.print_mode,
      exact_info: z.string().min(1).optional().describe("Exact allocation info. Omit info_filter."),
      pool_name: z.string().min(1).optional().describe("Exact pool name."),
      exact_address: z
        .ipv4()
        .optional()
        .describe("Exact allocated IPv4 address. Omit address_filter."),
      address_filter: z.string().optional(),
      owner_filter: z.string().min(1).optional().describe("Exact case-sensitive owner, e.g. DHCP."),
      mac_filter: z
        .string()
        .regex(/^[\da-fA-F:-]+$/)
        .optional()
        .describe("DHCP MAC substring, e.g. 02:AB. Matches the info field."),
      info_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Listing used IP pool addresses: pool=${a.pool_name}, address=${a.address_filter}`);
      if (a.exact_info && a.info_filter) return "Error: Choose exact_info or info_filter.";
      const filters: string[] = [];
      if (a.pool_name)
        filters.push(
          namedReferenceCondition(
            "/ip pool",
            "pool",
            a.pool_name,
            isRouterOS6Or7172(await routerOSVersion(ctx.device)),
          ),
        );
      if (a.exact_info) filters.push(`info=${quoted(a.exact_info)}`);
      if (a.exact_address && a.address_filter)
        return "Error: Choose exact_address or address_filter.";
      if (a.exact_address) filters.push(`address=${quoted(a.exact_address)}`);
      if (a.address_filter)
        filters.push(
          `address~${quoted(/^[0-9.]+$/.test(a.address_filter) ? a.address_filter.replaceAll(".", "[.]") : a.address_filter)}`,
        );
      if (a.mac_filter && a.owner_filter && a.owner_filter !== "DHCP")
        return "Error: mac_filter only applies to the DHCP owner.";
      if (a.owner_filter && !a.mac_filter) filters.push(`owner=${quoted(a.owner_filter)}`);
      if (a.mac_filter)
        filters.push(
          'owner="DHCP"',
          `info~${quoted(a.mac_filter.toUpperCase().replaceAll("-", ":"))}`,
        );
      if (a.info_filter) filters.push(`info~${quoted(a.info_filter)}`);

      return printInventory("/ip pool used", filters, a, ctx);
    },
  }),

  defineTool({
    name: "expand_ip_pool",
    title: "Expand IP Pool Ranges",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Appends additional IPv4 ranges to an existing pool (`/ip pool set`) without requiring" +
      " the caller to know the current ranges. Appends to the native ranges array on the router." +
      " Use `update_ip_pool` to replace the full range set. Accepts addresses, CIDRs and ranges in" +
      " hyphen notation e.g. `192.168.1.101-192.168.1.150`; multiple ranges comma-separated:" +
      " `10.0.0.51-10.0.0.60,10.0.0.70-10.0.0.80`. Returns the updated pool detail.",
    inputSchema: {
      name: z.string(),
      additional_ranges: z
        .string()
        .describe(
          'Hyphen-separated range(s) e.g. "192.168.1.101-192.168.1.150". Multiple ranges comma-separated: "10.0.0.51-10.0.0.60,10.0.0.70-10.0.0.80"',
        ),
    },
    async handler(a, ctx) {
      const ranges: string[] = a.additional_ranges.split(",").map((v: string) => v.trim());
      if (!ranges.every((v) => addressInterval(v, 4)))
        return "Error: Supply IPv4 addresses, CIDRs or ordered ranges.";
      const find = new Cmd("/ip pool find where").set("name", a.name);
      const print = await printWithRowIds("/ip pool print detail show-ids from=$ids", ctx);
      // Display text wraps ranges and can contain a misleading ranges= in comments.
      const cmd = new Cmd(
        `:local ids [${find.build()}]; :if ([:len $ids]=1) do={ :local old [/ip pool get $ids ranges]; :if ([:typeof $old]="array" && [:len $old]>0) do={ :local merged ($old,[:toarray ${quoted(ranges.join(","))}]); /ip pool set numbers=$ids ranges=$merged; :if ([:len [/ip pool get $ids ranges]]=[:len $merged]) do={ :put "expanded"; ${print} } } } else={ :put "missing" }`,
      );
      const reply = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      if (reply === "missing") return `IP pool '${a.name}' not found.`;
      if (!/^expanded\r?\n\*[\dA-F]+\s/i.test(reply) || looksLikeError(reply))
        return "Error: Expansion unconfirmed. Inspect the pool before retrying.";
      return `IP pool updated successfully:\n\n${reply.slice(8).trim()}`;
    },
  }),
];
