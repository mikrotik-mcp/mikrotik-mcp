import type { ToolContext } from "../core/context";
import {
  Cmd,
  parseItemId,
  looksLikeError,
  readBackUnavailable,
  routeTypeArg,
} from "../core/routeros";
import { isRouterOS6, isRouterOS725OrLater } from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import { rowId } from "./_row-operation";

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
  const legacy = (!ipv6 || a.type !== undefined) && (await isRouterOS6(ctx));
  const cmd = new Cmd(`${path} add`)
    .opt("copy-from", a.copy_from)
    .set("dst-address", a.dst_address)
    .opt("gateway", a.gateway)
    .opt("distance", a.distance)
    .opt("scope", a.scope)
    .opt("target-scope", a.target_scope)
    .opt(legacy && !ipv6 ? "routing-mark" : "routing-table", a.routing_table ?? a.routing_mark)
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
  const reply = (await executeMikrotikCommand(write, ctx)).trim();
  if (reply === "skipped") return "Error: No matching static source route. Refresh the table.";
  if (looksLikeError(reply)) return `Failed to add ${ipv6 ? "IPv6 " : ""}route: ${reply}`;
  const id = parseItemId(reply);
  if (!id?.startsWith("*"))
    return "Error: Route addition sent but unable to verify the new ID. Refresh before retrying.";
  const read = new Cmd(`${path} print detail where`).set(".id", id).raw("and static=yes");
  const details = await executeMikrotikCommand(read.build(), ctx);
  if (readBackUnavailable(details) || !/(?:^|\s)dst-address=/.test(details))
    return `Error: Route ${id} was added but readback failed. Refresh before retrying.`;
  return `${ipv6 ? "IPv6 route" : "Route"} added successfully. ID: ${id}\n\n${details}`;
}
