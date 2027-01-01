import { z } from "zod";
import type { ToolContext } from "../core/context";
import {
  Cmd,
  parseItemId,
  commandRejection,
  looksLikeError,
  readBackUnavailable,
  routeTypeArg,
} from "../core/routeros";
import { isRouterOS6, isRouterOS725OrLater } from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import { rowId } from "./_row-operation";
import { inspectArguments } from "./_checked-write";

export const staticDestination = z.union([z.cidrv4(), z.cidrv6(), z.ipv4(), z.ipv6()]);

export const routeCopyFrom = rowId
  .optional()
  .describe(
    "Stable .id of a static route in the same address family. Omitted settings, including disabled and blackhole, are inherited. To copy a blackhole as unicast, specify type=unicast and a gateway.",
  );

interface AddRouteArgs {
  dst_address: string;
  copy_from?: string;
  gateway?: string;
  distance?: number;
  scope?: number;
  target_scope?: number;
  routing_table?: string;
  routing_mark?: string;
  comment?: string;
  disabled?: boolean;
  vrf_interface?: string;
  pref_src?: string;
  check_gateway?: string;
  suppress_hw_offload?: boolean;
  type?: "unicast" | "blackhole";
  route_tag?: number;
}

/** Offload suppression depends on the device and command, even across CHR releases. */
export async function routeOffloadError(
  menu: "/ip/route" | "/ipv6/route",
  operation: "add" | "set",
  ctx: ToolContext,
) {
  if (await isRouterOS6(ctx)) return "Error: RouterOS 6 lacks suppress-hw-offload.";
  const args = await inspectArguments(`${menu}/${operation}`, ctx, true).catch(() => undefined);
  if (!args?.has("suppress-hw-offload"))
    return `Error: Cannot verify suppress-hw-offload for ${menu}/${operation}. No change sent.`;
}

/** RouterOS 6 has only the main IPv6 table and no blackhole type. */
export function legacyIpv6RouteError(a: Partial<AddRouteArgs> & { unset?: string[] }) {
  if (a.routing_table !== undefined && a.routing_table !== "main")
    return "Error: RouterOS 6 IPv6 routes only support the main table.";
  if (a.type === "blackhole") return "Error: RouterOS 6 lacks IPv6 blackhole routes.";
  if (
    a.pref_src !== undefined ||
    a.vrf_interface !== undefined ||
    a.unset?.some((k) => k === "pref-src" || k === "vrf-interface")
  )
    return "Error: RouterOS 6 IPv6 routes lack pref-src and vrf-interface.";
}

/** Include hidden route overrides and keep the host prefix length in the confirmation. */
export async function readStaticRoute(ctx: ToolContext, path: string, id: string) {
  const get = new Cmd(`${path} get`).set("number", id);
  const read = `:local state [${get.build()}]; :set ($state->"dst-address") [:tostr ($state->"dst-address")]; :put [:serialize to=json options=json.no-string-conversion value=$state]`;
  try {
    const row = JSON.parse(await executeMikrotikCommand(read, ctx));
    if (
      row?.[".id"] === id.toUpperCase() &&
      row.static === true &&
      !row.dynamic &&
      typeof row.disabled === "boolean" &&
      staticDestination.safeParse(row["dst-address"]).success &&
      (row.gateway === undefined || typeof row.gateway === "string") &&
      (row.blackhole === undefined || typeof row.blackhole === "boolean") &&
      typeof row["routing-table"] === "string" &&
      row["routing-table"]
    )
      return JSON.stringify(row);
  } catch {
    return undefined;
  }
}

/** Reset only the approved static prefix and verify both its destination and forwarding mode. */
export function staticRouteReset(
  path: string,
  id: string,
  cmd: Cmd,
  before: string,
  overrides: Record<string, string | number | boolean>,
) {
  const row = JSON.parse(before);
  const combined = path === "/routing route";
  const expected = {
    "dst-address": row["dst-address"],
    "routing-table": row["routing-table"],
    disabled: row.disabled,
    blackhole: combined && row.blackhole === true,
    gateway: combined ? row.gateway : undefined,
    ...overrides,
  };
  if (!expected.disabled && !expected.blackhole && !expected.gateway)
    return "Error: An enabled unicast route needs a gateway. Repeat it or stage with disabled=true.";
  const match = () => new Cmd(`${path} find where`).set(".id", id).raw("and static=yes");
  const target = match()
    .raw("and")
    .set("dst-address", row["dst-address"])
    .raw("and")
    .set("routing-table", row["routing-table"])
    .raw(row.disabled ? "and disabled=yes" : "and !disabled");
  const check = match();
  for (const [key, value] of Object.entries(expected)) {
    check.raw("and");
    if (key === "suppress-hw-offload" && typeof value === "boolean") check.bool(key, value);
    else if (value === false || value === undefined || (key === "comment" && value === ""))
      check.switch(key, false);
    else if (value === true) check.bool(key, true);
    else check.set(key, value);
  }
  return {
    command: `:if ([:len [${target.build()}]]=1) do={ ${cmd.build()} } else={ :put "skipped" }`,
    verify: `:put [:len [${check.build()}]]`,
  };
}

export async function addStaticRoute(
  path: "/ip route" | "/ipv6 route",
  a: AddRouteArgs,
  ctx: ToolContext,
): Promise<string> {
  ctx.info(`Adding ${path} to ${a.dst_address}`);
  const ipv6 = path === "/ipv6 route";
  if (ipv6 && a.route_tag !== undefined && (await isRouterOS725OrLater(ctx)))
    return "Error: Static IPv6 routes do not accept route-tag.";
  if (!a.copy_from && !a.gateway && a.type !== "blackhole" && !a.disabled)
    return "Error: Supply a gateway for a unicast route.";
  const legacy = await isRouterOS6(ctx);
  if (a.suppress_hw_offload !== undefined) {
    const issue = await routeOffloadError(ipv6 ? "/ipv6/route" : "/ip/route", "add", ctx);
    if (issue) return issue;
  }
  if (legacy && ipv6) {
    const issue = legacyIpv6RouteError(a);
    if (issue) return issue;
  }
  const cmd = new Cmd(`${path} add`)
    .opt("copy-from", a.copy_from)
    .set("dst-address", a.dst_address)
    .opt("gateway", a.gateway)
    .opt("distance", a.distance)
    .opt("scope", a.scope)
    .opt("target-scope", a.target_scope)
    .opt(
      legacy ? "routing-mark" : "routing-table",
      legacy && ipv6 ? undefined : (a.routing_table ?? a.routing_mark),
    )
    .opt("comment", a.comment)
    .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined)
    .opt("vrf-interface", a.vrf_interface)
    .opt("pref-src", a.pref_src)
    .opt("check-gateway", a.check_gateway)
    .opt("route-tag", a.route_tag)
    .bool("suppress-hw-offload", a.suppress_hw_offload);
  // A copied blackhole stays a blackhole even with a replacement gateway.
  if (legacy && a.type) cmd.set("type", a.type);
  else cmd.raw(routeTypeArg(a.type, !!a.copy_from));

  // Matching by prefix or gateway can mistake an existing ECMP route for the new row.
  let write = `:put [${cmd.build()}]`;
  if (a.copy_from) {
    const source = new Cmd(`${path} find where`).set(".id", a.copy_from).raw("and static=yes");
    write = `:if ([:len [${source.build()}]] = 1) do={ ${write} } else={ :put "skipped" }`;
  }
  const tableError =
    /^(?:failure:\s*)?(?:invalid or unexpected (?:vrf or )?routing[- ]table|input does not match any value of (?:vrf|routing-table))/i;
  const reply = (
    await executeMikrotikCommand(write, ctx).catch((error) => {
      const rejection = commandRejection(error);
      if (rejection && tableError.test(rejection)) return rejection;
      throw error;
    })
  ).trim();
  if (reply === "skipped") return "Error: No matching static source route. Refresh the table.";
  if (tableError.test(reply))
    return "Error: RouterOS rejected the VRF or routing table. Check the gateway lookup table after @ and the destination routing_table separately. Verify both exist on this router.";
  if (looksLikeError(reply)) return `Failed to add ${ipv6 ? "IPv6 " : ""}route: ${reply}`;
  const id = parseItemId(reply);
  if (!id?.startsWith("*"))
    return "Error: Route addition sent but unable to verify the new ID. Refresh before retrying.";
  const read = new Cmd(`${path} print detail where`).set(".id", id).raw("and static=yes");
  if (a.suppress_hw_offload !== undefined)
    read.raw("and").bool("suppress-hw-offload", a.suppress_hw_offload);
  const details = await executeMikrotikCommand(read.build(), ctx);
  if (readBackUnavailable(details) || !/(?:^|\s)dst-address=/.test(details))
    return `Error: Route ${id} was added but readback failed. Refresh before retrying.`;
  return `${ipv6 ? "IPv6 route" : "Route"} added successfully. ID: ${id}\n\n${details}`;
}
