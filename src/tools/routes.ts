/** IP routing table — `/ip route`. */
import { addressLiteral, canonicalAddress, referenceCondition, rowId } from "./_row-operation";
import { measurementTime, checkGateway, routeDistance, unsetProperties } from "../core/schema";
import { emptyRoutePrint, terse, printInventory, routePrintInput } from "./_terse";
import { z } from "zod";
import {
  addStaticRoute,
  routeOffloadError,
  routeCopyFrom,
  staticDestination,
} from "./_static-route";
import { staticRouteUnset } from "../core/routeros-config-fields";
import { monitorJSON, monitorOptions, monitorTiming } from "./_monitor";
import { summaryFields } from "../core/routeros-menus";
import { isRouterOS6, legacyProjection, legacyRows } from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import {
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  DANGEROUS,
  defineTool,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  yesno,
  routeTypeArg,
  matchClearedRouteField,
  readBackUnavailable,
  quoteValue,
  looksLikeError,
  hasConsoleError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
} from "../core/routeros";
import { notFoundMessage, ruleResolver } from "./_resolve-rule-id";

/**
 * `/ip route` ids move. Every add/remove renumbers the row positions, and a
 * `.id` can be reassigned over time, so a `route_id` is resolved to a concrete
 * `.id` immediately before it is used — never interpolated straight into a
 * command. Without this, `set <N>` edits row N while the verification read
 * (`where .id=<N>`) matches nothing, so the tool edits one route and reports
 * another.
 */
const resolveRouteId = ruleResolver("/ip route");

function routingTableFilter(legacy: boolean, table = "main") {
  // On RouterOS 6 main has no mark. An empty string matches zero routes.
  if (legacy) return table === "main" ? "!routing-mark" : `routing-mark=${quoteValue(table)}`;
  // 7.25.3 and 7.26rc4 resolve unknown table names to main and accept unique prefixes.
  return table === "main" ? "routing-table=main" : referenceCondition("routing-table", table);
}

const checkFields = summaryFields["/ip/route"]!.values.split(" ");

const routeNotFound = (id: string): string => notFoundMessage("Route", id, "list_routes");

/** A sent update is not a verified update when the follow-up read fails. */
async function readUpdatedRoute(
  id: string,
  ctx: Parameters<typeof executeMikrotikCommand>[1],
  suppress?: boolean,
): Promise<string> {
  try {
    const read = new Cmd("/ip route print detail where").set(".id", id);
    if (suppress !== undefined) read.raw("and").bool("suppress-hw-offload", suppress);
    const details = await executeMikrotikCommand(read.build(), ctx);
    if (readBackUnavailable(details) || !/(?:^|\s)dst-address=/.test(details)) {
      throw new Error("read-back returned no usable route record");
    }
    return details;
  } catch (error) {
    throw new Error(
      `Route ${id} update was sent, but verification failed: ${error instanceof Error ? error.message : String(error)}. ` +
        `The change may already be applied; do not retry the write blindly. Restore connectivity and call get_route with route_id=${id} to verify.`,
    );
  }
}

/**
 * RouterOS v7 dropped v6's `type=` property on `/ip route`: `blackhole` is a
 * bare keyword and `unreachable`/`prohibit` no longer exist (see routeTypeArg).
 */
const RouteType = z.enum(["unicast", "blackhole"]);

/** Shared enable/disable body for a single route. */
async function setRouteDisabled(
  routeId: string,
  disabled: boolean,
  ctx: Parameters<typeof executeMikrotikCommand>[1],
): Promise<string> {
  ctx.info(`Updating route: route_id=${routeId}`);
  const id = await resolveRouteId(routeId, ctx);
  if (!id) return routeNotFound(routeId);
  const result = await executeMikrotikCommand(
    `/ip route set ${quoteValue(id)} disabled=${yesno(disabled)}`,
    ctx,
  );
  if (looksLikeError(result)) return `Failed to update route: ${result}`;
  const details = await readUpdatedRoute(id, ctx);
  return `Route updated successfully:\n\n${details}`;
}

export const routeTools: ToolModule = [
  defineTool({
    name: "change_static_route",
    title: "Change One Static Route from the Combined Routing Table",
    annotations: DANGEROUS,
    description:
      "Use a fresh .id and dst-address from read_routeros_table on /routing/route. Changes only static IPv4 and IPv6 routes through /ip route or /ipv6 route. Confirm the routing table and management path before changing reachability. Omit confirm_target to preview locally. Set accepts comment, disabled and unset. Use unset to clear explicit route properties.",
    inputSchema: {
      action: z.enum(["set", "enable", "disable"]),
      route_id: rowId,
      dst_address: staticDestination.describe(
        "Exact destination from the listing. A bare host address means /32 or /128.",
      ),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: z.array(z.enum(staticRouteUnset)).min(1).max(staticRouteUnset.length).optional(),
      confirm_target: z
        .string()
        .optional()
        .describe("Repeat the exact device, destination and operation from the preview."),
    },
    async handler(a, ctx) {
      const changes = a.disabled !== undefined || a.comment !== undefined || a.unset !== undefined;
      if ((a.action === "set") !== changes)
        return "Error: Only set accepts and requires comment, disabled or unset.";
      if (a.unset && new Set(a.unset).size !== a.unset.length)
        return "Error: Duplicate unset field.";
      const ipv6 = a.dst_address.includes(":");
      const path = ipv6 ? "/ipv6 route" : "/ip route";
      const cmd = new Cmd(`${path} ${a.action}`)
        .set("numbers", a.route_id)
        .bool("disabled", a.disabled)
        .opt("comment", a.comment)
        .unset(a.unset);
      const target = JSON.stringify([ctx.device ?? "default", a.dst_address, cmd.build()]);
      if (a.confirm_target === undefined) return `Preview only. Supply confirm_target: ${target}`;
      if (a.confirm_target !== target) return "Error: Confirm the exact route change.";
      const match = new Cmd(`${path} find where`).set(".id", a.route_id).raw("and static=yes and");
      // Earlier inventory replies could lose /128. Keep the stable ID and static guard.
      const destination = canonicalAddress(a.dst_address);
      if (destination.includes("/")) match.set("dst-address", destination);
      else
        match
          .raw("(")
          .set("dst-address", destination)
          .raw("or")
          .set("dst-address", `${destination}/${ipv6 ? 128 : 32}`)
          .raw(")");
      const write = new Cmd(`:if ([:len [${match.build()}]] = 1) do={`)
        .raw(cmd.build())
        .raw('; :put "changed" } else={ :put "skipped" }');
      const reply = (await executeMikrotikCommand(write.build(), ctx)).trim();
      if (reply === "skipped") return "Skipped. No static route matches this ID and destination.";
      if (reply !== "changed") return "Error: Static route change unconfirmed. Refresh the table.";
      const disabled = a.action === "set" ? a.disabled : a.action === "disable";
      // CHR omits false route flags. An enabled route may not match disabled=no.
      if (disabled !== undefined) match.raw(disabled ? "and disabled=yes" : "and !disabled");
      if (a.comment !== undefined) {
        if (a.comment === "") match.raw('and (!comment or comment="")');
        else match.raw("and").set("comment", a.comment);
      }
      for (const key of a.unset ?? []) matchClearedRouteField(match, key);
      const result = await executeMikrotikCommand(`:put [:len [${match.build()}]]`, ctx);
      return result.trim() === "1"
        ? `Static route ${a.route_id} change verified.`
        : "Error: Route readback did not match. Refresh before retrying.";
    },
  }),
  defineTool({
    name: "add_route",
    title: "Add IPv4 Static Route",
    annotations: WRITE,
    description:
      "Adds an IPv4 static route (`/ip route add`) to the routing table — use this to define any " +
      "non-default unicast next-hop (host, subnet, or summarized prefix). " +
      "For the 0.0.0.0/0 default gateway use add_default_route; for null/drop routes use " +
      "add_blackhole_route; for IPv6 use add_ipv6_route. " +
      "`distance` sets priority (1–255, lower wins); `routing_table` assigns the route to a " +
      'policy-routing table (must already exist — see add_routing_table); `check_gateway` ("ping" ' +
      'or "arp") enables active gateway monitoring. ' +
      "Use copy_from to inherit a static route, including its enabled state. Supply disabled=true to stage a copy. " +
      "Returns the created route's detail including its `.id`.",
    inputSchema: {
      copy_from: routeCopyFrom,
      dst_address: z.string().min(1).describe('CIDR e.g. "0.0.0.0/0", "192.168.1.0/24"'),
      gateway: z
        .string()
        .min(1)
        .optional()
        .describe("Next hop. Omit for blackhole or to inherit a static route gateway."),
      distance: routeDistance().optional().describe("1-255 (lower = higher priority)"),
      scope: z.number().int().min(0).max(255).optional(),
      target_scope: z.number().int().min(0).max(255).optional(),
      routing_table: z
        .string()
        .optional()
        .describe('Policy-routing table name, e.g. "main" or a custom table (RouterOS v7)'),
      routing_mark: z
        .string()
        .optional()
        .describe("Deprecated alias for routing_table (RouterOS v6 name)"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      vrf_interface: z.string().optional(),
      pref_src: z.string().optional(),
      check_gateway: checkGateway.optional(),
      suppress_hw_offload: z
        .boolean()
        .optional()
        .describe("Exclude route from hardware (HW) offloading"),
      type: RouteType.optional().describe(
        '"unicast" (default) or "blackhole" (drop silently). RouterOS v7 has no ' +
          '"unreachable"/"prohibit" route types.',
      ),
    },
    async handler(a, ctx) {
      return addStaticRoute("/ip route", a, ctx);
    },
  }),

  defineTool({
    name: "list_routes",
    title: "List IPv4 Routes",
    annotations: READ,
    description:
      "Lists IPv4 routes from `/ip route` with optional filters — the primary tool for inspecting " +
      "what routes the router knows. `dst_filter` and `gateway_filter` match patterns. Use exact_dst and exact_gateway for equality. " +
      "`routing_table_filter` and `distance_filter` do exact matching; " +
      "`active_only`/`disabled_only`/`dynamic_only`/`static_only` are boolean flags. " +
      "For a table-scoped view of active routes use get_routing_table; for counts and summary stats " +
      "use get_route_statistics; for IPv6 use list_ipv6_routes. " +
      "Returns all matching route entries.",
    inputSchema: {
      ...routePrintInput,
      terse,
      detail: z.boolean().default(false),
      show_ids: z
        .boolean()
        .default(false)
        .describe("Include stable RouterOS IDs for changes and copy_from."),
      dst_filter: z.string().optional(),
      gateway_filter: z.string().optional(),
      routing_table_filter: z
        .string()
        .optional()
        .describe("Exact table name on v7 or routing mark on v6. Use main for unmarked v6 routes."),
      routing_mark_filter: z
        .string()
        .optional()
        .describe("Deprecated alias for routing_table_filter"),
      active_only: z.boolean().default(false),
      disabled_only: z.boolean().default(false),
      dynamic_only: z.boolean().default(false),
      static_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing routes with filters: dst=${a.dst_filter}, gateway=${a.gateway_filter}`);
      const filters: string[] = [];
      if (a.exact_dst && a.dst_filter) return "Error: Choose exact_dst or dst_filter.";
      if (a.exact_gateway && a.gateway_filter)
        return "Error: Choose exact_gateway or gateway_filter.";
      if (a.exact_dst)
        filters.push(`dst-address=${addressLiteral(a.exact_dst, await isRouterOS6(ctx))}`);
      if (a.exact_gateway) filters.push(`gateway=${quoted(a.exact_gateway)}`);
      if (a.dst_filter) filters.push(`dst-address~${quoted(a.dst_filter)}`);
      if (a.gateway_filter) filters.push(`gateway~${quoted(a.gateway_filter)}`);
      const tableFilter = a.routing_table_filter ?? a.routing_mark_filter;
      if (tableFilter) filters.push(routingTableFilter(await isRouterOS6(ctx), tableFilter));
      if (a.distance_filter !== undefined)
        filters.push(`distance=${quoteValue(a.distance_filter)}`);
      if (a.active_only) filters.push("active=yes");
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.dynamic_only) filters.push("dynamic=yes");
      if (a.static_only) filters.push("static=yes");

      return printInventory("/ip route", filters, a, ctx);
    },
  }),

  defineTool({
    name: "get_route",
    title: "Get IPv4 Route Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single IPv4 route (`/ip route print detail where .id=…`) — " +
      "use this after list_routes to inspect one entry's flags, nexthop, distance, scope, and " +
      "all attributes. `route_id` is the `*N` or `N` `.id` value from list_routes. " +
      "For listing multiple routes use list_routes; for a table-scoped view use get_routing_table. " +
      "Returns the complete detail block for that route, or a not-found message.",
    inputSchema: {
      route_id: z.string().describe('"*N" or "N" from list output e.g. "*3"'),
    },
    async handler(a, ctx) {
      ctx.info(`Getting route details: route_id=${a.route_id}`);
      const id = await resolveRouteId(a.route_id, ctx);
      if (!id) return routeNotFound(a.route_id);
      const result = await executeMikrotikCommand(`/ip route print detail where .id=${id}`, ctx);
      return isEmpty(result) ? routeNotFound(a.route_id) : `ROUTE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_route",
    title: "Update IPv4 Route",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 static route (`/ip route set`) — change its gateway, dst-address, " +
      "distance, scope, routing-table, VRF interface, preferred-source, or gateway check method. " +
      "`route_id` is the `*N` `.id` from list_routes. " +
      'Pass an empty string ("") for `routing_table`, `vrf_interface`, or `pref_src` to clear those fields. ' +
      "For toggling active state without editing attributes use enable_route / disable_route. " +
      "Returns the updated route detail.",
    inputSchema: {
      unset: unsetProperties,
      route_id: z.string().describe('"*N" or "N" from list output e.g. "*3"'),
      dst_address: z.string().optional().describe('CIDR e.g. "192.168.1.0/24"'),
      gateway: z.string().optional(),
      distance: routeDistance().optional().describe("1-255"),
      scope: z.number().int().min(0).max(255).optional(),
      target_scope: z.number().int().min(0).max(255).optional(),
      routing_table: z
        .string()
        .optional()
        .describe('Policy-routing table name (RouterOS v7). Use "" to return to main.'),
      routing_mark: z
        .string()
        .optional()
        .describe("Deprecated alias for routing_table (RouterOS v6 name)"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      vrf_interface: z.string().optional(),
      pref_src: z.string().optional(),
      check_gateway: checkGateway.optional(),
      suppress_hw_offload: z
        .boolean()
        .optional()
        .describe("Exclude route from hardware (HW) offloading"),
      type: RouteType.optional().describe(
        '"blackhole" makes the route drop traffic; "unicast" turns a blackhole route back into a ' +
          "normal next-hop route.",
      ),
    },
    async handler(a, ctx) {
      if (a.type !== undefined && (a.unset?.includes("type") || a.unset?.includes("blackhole")))
        return "Error: Cannot set and clear the route type together.";
      if (a.suppress_hw_offload !== undefined) {
        const issue = await routeOffloadError("/ip/route", "set", ctx);
        if (issue) return issue;
      }
      ctx.info(`Updating route: route_id=${a.route_id}`);
      const id = await resolveRouteId(a.route_id, ctx);
      if (!id) return routeNotFound(a.route_id);
      const base = `/ip route set ${quoteValue(id)}`;
      const cmd = new Cmd(base);
      if (a.dst_address) cmd.set("dst-address", a.dst_address);
      if (a.gateway) cmd.set("gateway", a.gateway);
      if (a.distance !== undefined) cmd.set("distance", a.distance);
      if (a.scope !== undefined) cmd.set("scope", a.scope);
      if (a.target_scope !== undefined) cmd.set("target-scope", a.target_scope);
      // v7 property is `routing-table`; `routing_mark` is the v6-named alias.
      const table = a.routing_table ?? a.routing_mark;
      if (table !== undefined) {
        // v7 requires a table name and rejects !routing-table.
        if (await isRouterOS6(ctx)) {
          if (table === "") cmd.switch("routing-mark", false);
          else cmd.set("routing-mark", table);
        } else cmd.set("routing-table", table || "main");
      }
      if (a.comment !== undefined) cmd.raw(`comment=${quoteValue(a.comment)}`);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      if (a.vrf_interface !== undefined) {
        cmd.raw(
          a.vrf_interface === ""
            ? "!vrf-interface"
            : `vrf-interface=${quoteValue(a.vrf_interface)}`,
        );
      }
      if (a.pref_src !== undefined) {
        cmd.raw(a.pref_src === "" ? "!pref-src" : `pref-src=${quoteValue(a.pref_src)}`);
      }
      if (a.check_gateway !== undefined) cmd.raw(`check-gateway=${quoteValue(a.check_gateway)}`);
      if (a.suppress_hw_offload !== undefined)
        cmd.bool("suppress-hw-offload", a.suppress_hw_offload);
      if (a.type !== undefined)
        cmd.raw((await isRouterOS6(ctx)) ? `type=${a.type}` : routeTypeArg(a.type, true));

      const built = cmd.unset(a.unset).build();
      if (built === base) return "No updates specified.";

      const result = await executeMikrotikCommand(built, ctx);
      if (looksLikeError(result)) return `Failed to update route: ${result}`;

      const details = await readUpdatedRoute(id, ctx, a.suppress_hw_offload);
      // Name the resolved .id: when the caller passed a row position, this is
      // the only way they can tell WHICH route actually changed.
      return `Route ${id} updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_route",
    title: "Remove IPv4 Route",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPv4 route (`/ip route remove`) — verifies the entry exists first " +
      "(count-only check) then removes it. `route_id` is the `*N` `.id` from list_routes. " +
      "To temporarily take a route out of service without deleting it use disable_route instead. " +
      "Confirms deletion or reports not-found.",
    inputSchema: {
      route_id: z.string().describe('"*N" or "N" from list output e.g. "*3"'),
    },
    async handler(a, ctx) {
      ctx.info(`Removing route: route_id=${a.route_id}`);
      const id = await resolveRouteId(a.route_id, ctx);
      if (!id) return routeNotFound(a.route_id);

      // Show what is about to be deleted, resolved to its .id — a row position
      // that drifted between the caller's list and this call would otherwise
      // delete a neighbouring route with no trace of which one it was.
      const doomed = await executeMikrotikCommand(`/ip route print detail where .id=${id}`, ctx);
      const result = await executeMikrotikCommand(`/ip route remove ${id}`, ctx);
      if (looksLikeError(result)) return `Failed to remove route: ${result}`;
      return `Route ${id} removed successfully. Removed entry was:\n\n${doomed}`;
    },
  }),

  defineTool({
    name: "enable_route",
    title: "Enable IPv4 Route",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Activates a disabled IPv4 route (`/ip route set disabled=no`) — makes it eligible for " +
      "route selection without altering any other attributes. " +
      "`route_id` is the `*N` `.id` from list_routes. " +
      "To deactivate a route use disable_route; to remove it permanently use remove_route. " +
      "Returns the updated route detail.",
    inputSchema: {
      route_id: z.string().describe('"*N" or "N" from list output e.g. "*3"'),
    },
    async handler(a, ctx) {
      return setRouteDisabled(a.route_id, false, ctx);
    },
  }),

  defineTool({
    name: "disable_route",
    title: "Disable IPv4 Route",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Deactivates an IPv4 route (`/ip route set disabled=yes`) — removes it from route selection " +
      "without deleting it so it can be re-enabled later. " +
      "`route_id` is the `*N` `.id` from list_routes. " +
      "To re-activate use enable_route; to permanently delete use remove_route. " +
      "Returns the updated route detail.",
    inputSchema: {
      route_id: z.string().describe('"*N" or "N" from list output e.g. "*3"'),
    },
    async handler(a, ctx) {
      return setRouteDisabled(a.route_id, true, ctx);
    },
  }),

  defineTool({
    name: "get_routing_table",
    title: "Get IPv4 Routing Table by Name",
    annotations: READ,
    description:
      "Reads IPv4 route entries from one routing table, including an explicit main filter on RouterOS v7. " +
      'Designed for policy-routing setups with multiple tables (e.g. "main", "ISP1", "ISP2"). ' +
      'Filters by `table_name` (default "main"), optional `protocol_filter`, and `active_only` ' +
      "(default true, showing only routes currently used for forwarding). " +
      "For an unfiltered list across all tables use list_routes; for total/active/static counts " +
      "use get_route_statistics. Returns matching route entries from the specified table.",
    inputSchema: {
      table_name: z.string().min(1).default("main"),
      protocol_filter: z
        .enum([
          "static",
          "connect",
          "connected",
          "rip",
          "bgp",
          "ospf",
          "is-is",
          "isis",
          "dhcp",
          "vpn",
          "modem",
          "bgp-mpls-vpn",
        ])
        .optional()
        .describe(
          "Match the route source flag. connected and isis are aliases for connect and is-is.",
        ),
      active_only: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info(`Getting routing table: table=${a.table_name}`);
      const legacy = await isRouterOS6(ctx);
      const cmd = new Cmd("/ip route print where").raw(routingTableFilter(legacy, a.table_name));
      const source = a.protocol_filter;
      if (source)
        cmd.bool(source === "connected" ? "connect" : source === "isis" ? "is-is" : source, true);
      if (a.active_only) cmd.bool("active", true);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to get routing table: ${result}`;
      return emptyRoutePrint(result)
        ? `No routes found in table '${a.table_name}'.`
        : `ROUTING TABLE (${a.table_name}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "check_route_path",
    title: "Check IPv4 Route Path",
    annotations: READ,
    description:
      "Lists active routes covering an IPv4 destination in one table (default main), without sending traffic. " +
      "Uses a bounded active-route query with routing-mark on v6 and routing-table on v7. " +
      "For listing all known routes use list_routes; for a named-table view use get_routing_table. " +
      "More than one prefix may match. Review the most specific prefix and any equal-cost paths.",
    inputSchema: {
      destination: z.ipv4(),
      routing_table: z
        .string()
        .min(1)
        .optional()
        .describe('Policy-routing table name (v7) or routing-mark (v6), e.g. "VPN"'),
    },
    async handler(a, ctx) {
      ctx.info(`Checking route path to: ${a.destination}`);
      const table = a.routing_table;

      // route check can stream indefinitely even on v6. Read the covering routes once.
      const legacy = await isRouterOS6(ctx);
      // `<dest> in dst-address` finds routes whose prefix COVERS the target
      // (e.g. 0.0.0.0/0 covers 8.8.8.8).  The old `dst-address in <dest>`
      // was backwards — it checked if the route prefix was a SUBSET of the
      // target, so only an exact /32 match ever returned.
      const cmd = new Cmd("/ip route print detail where")
        .raw(quoteValue(a.destination))
        .raw("in dst-address active=yes");
      const result = await executeMikrotikCommand(
        cmd.raw(routingTableFilter(legacy, table)).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to check route to ${a.destination}: ${result}`;
      if (emptyRoutePrint(result)) {
        return `No active route to ${a.destination}${table ? ` in table '${table}'` : ""}.`;
      }
      return `ROUTE PATH TO ${a.destination}:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_route_cache",
    title: "Get IPv4 Route Cache / Forwarding Table",
    annotations: READ,
    description:
      "Shows the IPv4 route cache or active forwarding table — version-aware: on RouterOS v6 reads " +
      "the real per-flow route cache (`/ip route cache print`); on v7+ (where the cache was removed) " +
      "returns active `/ip route` entries with active=yes (the FIB equivalent). " +
      "Use this to inspect what the dataplane is actually forwarding. " +
      "For all routes including inactive/disabled entries use list_routes. " +
      "Returns cache entries (v6) or active forwarding-table entries (v7+).",
    async handler(_a, ctx) {
      ctx.info("Getting route cache");
      // v6: a real per-flow route cache exists.
      const cache = await executeMikrotikCommand("/ip route cache print", ctx);
      if (!commandUnsupported(cache)) {
        if (looksLikeError(cache)) return `Failed to get route cache: ${cache}`;
        return isEmpty(cache) ? "Route cache is empty." : `ROUTE CACHE:\n\n${cache}`;
      }
      // v7+: the cache was removed — the forwarding table is the active routes (FIB).
      const fib = await executeMikrotikCommand("/ip route print where active=yes", ctx);
      if (looksLikeError(fib)) return `Failed to read forwarding table: ${fib}`;
      return isEmpty(fib)
        ? "No active routes in the forwarding table."
        : `ACTIVE FORWARDING TABLE (RouterOS v7+ has no separate route cache; showing active /ip route entries):\n\n${fib}`;
    },
  }),

  defineTool({
    name: "flush_route_cache",
    title: "Flush IPv4 Route Cache",
    annotations: DESTRUCTIVE,
    description:
      "Clears the IPv4 per-flow route cache (`/ip route cache flush`) — forces the dataplane to " +
      "re-resolve nexthops from the routing table, useful after manual route changes that have not " +
      "yet propagated to the cache. " +
      "Version-aware: on RouterOS v7+ there is no separate cache (the FIB is rebuilt directly from " +
      "`/ip route`), so this is a no-op and reports accordingly. " +
      "To view the current cache before flushing use get_route_cache.",
    async handler(_a, ctx) {
      ctx.info("Flushing route cache");
      const result = await executeMikrotikCommand("/ip route cache flush", ctx);
      if (commandUnsupported(result)) {
        return "No route cache to flush — RouterOS v7+ has no separate route cache (the forwarding table is rebuilt from /ip route directly), so this is a no-op.";
      }
      if (looksLikeError(result)) return `Failed to flush route cache: ${result}`;
      return result.trim() ? `Flush result: ${result}` : "Route cache flushed successfully.";
    },
  }),

  defineTool({
    name: "add_default_route",
    title: "Add IPv4 Default Route",
    annotations: WRITE,
    description:
      "Adds an IPv4 default route (`/ip route add dst-address=0.0.0.0/0`) with gateway health " +
      "monitoring — a convenience wrapper around add_route fixed to the 0.0.0.0/0 prefix. " +
      '`check_gateway` defaults to "ping" (active gateway probing); set `distance` to control ' +
      "failover priority when multiple default routes exist. " +
      "For any other prefix use add_route; for null/drop routes use add_blackhole_route; " +
      "for IPv6 use add_ipv6_route. Returns the created route detail including its `.id`.",
    inputSchema: {
      gateway: z.string(),
      distance: routeDistance().default(1),
      comment: z.string().optional(),
      check_gateway: checkGateway.default("ping"),
    },
    async handler(a, ctx) {
      return addStaticRoute(
        "/ip route",
        {
          dst_address: "0.0.0.0/0",
          gateway: a.gateway,
          distance: a.distance,
          comment: a.comment || "Default route",
          check_gateway: a.check_gateway,
        },
        ctx,
      );
    },
  }),

  defineTool({
    name: "add_blackhole_route",
    title: "Add IPv4 Blackhole Route",
    annotations: WRITE,
    description:
      "Adds an IPv4 null/blackhole route (`/ip route add … blackhole`) — traffic to `dst_address` " +
      "is silently dropped at the routing layer without generating an ICMP unreachable. " +
      "Used for traffic engineering, bogon suppression, or null-routing abusive prefixes. " +
      "For a normal next-hop route use add_route; for a default gateway use add_default_route. " +
      "Returns the created route's `.id` on success.",
    inputSchema: {
      dst_address: z.string().describe('CIDR e.g. "10.0.0.0/8"'),
      distance: routeDistance().default(1).describe("1-255"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      return addStaticRoute("/ip route", { ...a, type: "blackhole" }, ctx);
    },
  }),

  defineTool({
    name: "get_route_statistics",
    title: "Get IPv4 Route Statistics",
    annotations: READ,
    description:
      "Returns a count summary of the IPv4 routing table (`/ip route print count-only`) broken down " +
      "by total, active, dynamic, static, and disabled entries — a fast health-check without " +
      "returning the full route list. " +
      "For the actual route entries use list_routes; for a named-table view use get_routing_table. " +
      "Returns a formatted ROUTE STATISTICS block with five counters.",
    async handler(_a, ctx) {
      ctx.info("Getting route statistics");
      const total = await executeMikrotikCommand("/ip route print count-only", ctx);
      const active = await executeMikrotikCommand(
        "/ip route print count-only where active=yes",
        ctx,
      );
      const dynamic = await executeMikrotikCommand(
        "/ip route print count-only where dynamic=yes",
        ctx,
      );
      const staticCount = await executeMikrotikCommand(
        "/ip route print count-only where static=yes",
        ctx,
      );
      const disabled = await executeMikrotikCommand(
        "/ip route print count-only where disabled=yes",
        ctx,
      );

      const stats = [
        `Total routes: ${total.trim()}`,
        `Active routes: ${active.trim()}`,
        `Dynamic routes: ${dynamic.trim()}`,
        `Static routes: ${staticCount.trim()}`,
        `Disabled routes: ${disabled.trim()}`,
      ];

      return `ROUTE STATISTICS:\n\n${stats.join("\n")}`;
    },
  }),
  defineTool({
    name: "check_ip_route",
    title: "Check IPv4 forwarding",
    annotations: READ,
    description:
      "Ask /ip route check for the selected IPv4 next hop, optionally with a source. Defaults to one sample. A failed status can also mean a blackhole. Use check_route_path to inspect covering prefixes.",
    inputSchema: {
      dst_ip: z.ipv4(),
      src_ip: z.ipv4().optional(),
      ...monitorOptions,
      once: z
        .boolean()
        .optional()
        .describe("Default one sample. Use false for a timed check (default 3s)."),
      duration: z
        .union([z.number().int().min(1).max(15), measurementTime(20, 15000).unwrap()])
        .optional()
        .describe(
          "Integer seconds or RouterOS time from 20ms to 15s. At most 25 intervals. Omit once=true.",
        ),
      interval: measurementTime(20, 15000).describe(
        "Sample every 20ms to 15s during a timed check. Default 1s.",
      ),
      freeze_frame_interval: monitorOptions.freeze_frame_interval.describe(
        "RouterOS 7 display refresh from 20ms to 30s.",
      ),
      proplist: z
        .array(z.enum(checkFields))
        .min(1)
        .max(checkFields.length)
        .optional()
        .describe("Distinct route check columns. Include status to see failed lookups."),
      as_value: monitorOptions.as_value.describe(
        "Return a single JSON result even with duration. Omit for a text series.",
      ),
    },
    async handler(a, ctx) {
      const duration = a.duration ?? (a.once === false ? 3 : undefined);
      if (a.once && duration !== undefined) return "Error: Omit once=true with duration.";
      if (a.interval && duration === undefined)
        return "Error: Supply duration or once=false for interval.";
      const columns = a.proplist ?? checkFields;
      if (new Set(columns).size !== columns.length)
        return "Error: Choose distinct route check columns.";
      const timing = monitorTiming(
        typeof duration === "number" ? `${duration}s` : duration,
        a.interval,
        a.freeze_frame_interval,
      );
      if (typeof timing === "string") return timing;
      const { windowMs, stepMs, refreshMs } = timing;
      // RouterOS can wait out the final interval even after duration expires.
      const step = stepMs ?? 1000;
      const waitMs = windowMs ? Math.ceil(windowMs / step) * step : 3000;
      if (waitMs > 15000) return "Error: Choose intervals that finish within 15 seconds.";
      const legacy = (a.as_value || a.proplist || refreshMs) && (await isRouterOS6(ctx));
      if (legacy && refreshMs)
        return "Error: RouterOS 6 route check does not support freeze_frame_interval.";
      const cmd = new Cmd("/ip route check")
        .set("dst-ip", a.dst_ip)
        .opt("src-ip", a.src_ip)
        .raw(windowMs ? undefined : "once")
        .opt(
          "duration",
          typeof duration === "number" ? `${duration}s` : windowMs && `${windowMs}ms`,
        )
        .opt("interval", stepMs && `${stepMs}ms`)
        .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
        .raw(a.without_paging ? "without-paging" : undefined)
        .raw(a.as_value ? "as-value" : undefined)
        .opt("proplist", legacy ? undefined : a.proplist?.join(","));
      const read = !a.as_value
        ? cmd.build()
        : legacy
          ? `:local row [${cmd.build()}]; ${legacyProjection(columns)}`
          : cmd.jsonResult(true);
      const unsupported =
        "Error: This RouterOS version lacks /ip route check. Use check_route_path for covering routes.";
      const failure = "Error: Route check unavailable.";
      const empty =
        "Error: No selected route fields returned. Include status to see failed lookups.";
      try {
        const out = await executeMikrotikCommand(read, ctx, { maxMs: waitMs + 3000 });
        if (commandUnsupported(out)) return unsupported;
        if (hasConsoleError(out)) return failure;
        if (isEmpty(out)) return a.proplist ? empty : "No route result.";
        if (!a.as_value) {
          if (!legacy || !a.proplist) return out;
          // RouterOS 6 lacks proplist. Keep every selected line in the timed series.
          return (
            out
              .split(/\r?\n/)
              .filter((line) => columns.includes(line.split(":")[0]!.trim()))
              .join("\n") || empty
          );
        }
        if (!legacy) return monitorJSON(out, columns, empty);
        const rows = legacyRows(out, columns);
        if (rows.length !== 1) return failure;
        const values = Object.entries(rows[0]!).filter(([, v]) => v !== "");
        return values.length ? JSON.stringify(Object.fromEntries(values)) : empty;
      } catch (error) {
        return commandUnsupported(String(error)) ? unsupported : failure;
      }
    },
  }),
];
