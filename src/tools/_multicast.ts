import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { isRouterOS7172, routerOSVersion } from "../core/routeros-v6";
import { canonicalAddress, interfaceNameError, rowId } from "./_row-operation";
import { resolveRoutingInterfaces, routingInterfaces } from "./_interface-refs";
import { peerAddress } from "../core/schema";

export const gmpMenu = "/routing/gmp",
  mfcMenu = "/routing/igmp-proxy/mfc";
export const multicastResets: Record<string, { required: string[]; warning: string }> = {
  [gmpMenu]: {
    required: [],
    warning:
      "Repeat sources and exclude to preserve the source filter. Clearing sources can request traffic from every source.",
  },
  [mfcMenu]: {
    required: ["group", "source", "upstream-interface", "disabled"],
    warning:
      "Supply group, source, upstream-interface and disabled. An empty reset can enable a zero-address rule. Repeat downstream-interfaces to preserve the forwarding destinations.",
  },
};
const list = z.string().overwrite((v) =>
  v
    .split(",")
    .map((x) => x.trim())
    .join(","),
);
const multicast = (v: string) => ipaddr.parse(v).range() === "multicast";
const unicast = (v: string) =>
  !["unspecified", "broadcast", "multicast"].includes(ipaddr.parse(v).range());
export const mfcGroup = z
  .ipv4()
  .refine((v) => z.ipv4().safeParse(v).success && multicast(v), "Use an IPv4 multicast group.");
export const mfcSource = z
  .ipv4()
  .refine(
    (v) => z.ipv4().safeParse(v).success && unicast(v),
    "Use the sender's unicast IPv4 address.",
  );
export const gmpGroups = list
  .refine((v) => v.split(",").every((x) => peerAddress.safeParse(x).success && multicast(x)))
  .describe("Comma-separated IPv4 or IPv6 multicast group addresses.");
export const gmpSources = list
  .refine((v) => !v || v.split(",").every((x) => peerAddress.safeParse(x).success && unicast(x)))
  .describe("Comma-separated unicast source addresses. Empty text clears the source list.");
type Values = Record<string, unknown>;

/** Check multicast addressing and resolve interfaces before either tool surface sends a change. */
export async function multicastError(ctx: ToolContext, menu: string, a: Values, op: string) {
  const gmp = menu === gmpMenu;
  const source = a.copy_from ?? a["copy-from"];
  const up = "upstream_interface" in a ? "upstream_interface" : "upstream-interface";
  const down = "downstream_interfaces" in a ? "downstream_interfaces" : "downstream-interfaces";
  if (
    op === "add" &&
    !source &&
    (gmp ? !a.interfaces || !a.groups : !a.group || !a.source || !a[up])
  )
    return gmp ? "Supply interfaces and groups." : "Supply group, source and upstream-interface.";
  if (!gmp) {
    if (a.group !== undefined && !mfcGroup.safeParse(a.group).success)
      return "Supply a multicast IPv4 group.";
    if (a.source !== undefined && !mfcSource.safeParse(a.source).success)
      return "Supply the sender's unicast IPv4 address.";
    if (a[up] !== undefined && typeof a[up] !== "string")
      return "Supply a complete upstream interface name.";
    const targets = a[down];
    if (targets !== undefined && !routingInterfaces.safeParse(targets).success)
      return "Supply downstream interface names.";
    const names =
      typeof targets === "string" && targets ? targets.split(",").map((n) => n.trim()) : [];
    if (targets !== undefined) a[down] = names.join(",");
    if (typeof a[up] === "string") names.push(a[up]);
    if (new Set(names).size !== names.length)
      return "Use distinct upstream and downstream interfaces.";
    for (const name of names)
      if (await interfaceNameError(ctx, name)) return "Supply exact existing interface names.";
    if (op === "add" && a["copy-from"] !== undefined) {
      if (!rowId.safeParse(source).success) return "Supply a stable source ID.";
      const check = new Cmd("/routing igmp-proxy mfc print count-only where")
        .set(".id", String(source))
        .raw("and !dynamic");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Static copy source missing.";
    }
    return;
  }
  if (a.comment !== undefined && isRouterOS7172(await routerOSVersion(ctx.device)))
    return "RouterOS 7.17.2 lacks the GMP comment field.";
  for (const [key, schema] of [
    ["groups", gmpGroups],
    ["sources", gmpSources],
  ] as const) {
    if (a[key] === undefined) continue;
    const parsed = schema.safeParse(a[key]);
    if (!parsed.success) return schema.description;
    a[key] = parsed.data;
  }
  if (a.interfaces !== undefined) {
    const value = routingInterfaces.safeParse(a.interfaces);
    const resolved =
      value.success && value.data && (await resolveRoutingInterfaces(ctx, value.data));
    if (!resolved) return "Use exact existing interface or interface list names or stable IDs.";
    a.interfaces = resolved.names;
  }
}

/** RouterOS returns these lists in stored order, with semicolons between entries. */
export async function verifyMulticast(
  ctx: ToolContext,
  path: string,
  id: string,
  a: Values,
  unset: string[] = [],
) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (path === "/routing igmp-proxy mfc") check.raw("and !dynamic");
  for (const [input, value] of Object.entries(a)) {
    if (value === undefined || ["copy_from", "copy-from", "id", "confirm", "unset"].includes(input))
      continue;
    const key = input.replaceAll("_", "-");
    check.raw("and");
    if (key === "exclude") check.switch(key, value === true || value === "yes");
    else if (typeof value === "boolean") check.bool(key, value);
    else if (typeof value !== "string")
      return "Error: Unexpected multicast value. Check the stored configuration.";
    else if (key === "comment" && value === "") check.switch(key, false);
    else if (["interfaces", "groups", "sources", "downstream-interfaces"].includes(key)) {
      const saved = value
        .split(",")
        .map((x) => (key === "groups" || key === "sources" ? canonicalAddress(x) : x))
        .join(";");
      check.raw(`([:tostr $"${key}"]=${quoted(saved)})`);
    } else check.set(key, value);
  }
  for (const key of unset)
    if (a[key] === undefined && ["sources", "exclude", "downstream-interfaces"].includes(key))
      check.raw("and").raw(`([:tostr $"${key}"]="")`);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Multicast configuration unconfirmed. Verify the selected row before retrying.";
}

/** Apply the same validation and readback to dedicated add and edit operations. */
export function multicastChecks(menu: string) {
  return {
    validate: async (a: Values, op: string, ctx: ToolContext) => {
      // MFC accepts an empty destination list instead of the usual !property form.
      if (menu === mfcMenu && Array.isArray(a.unset)) {
        if (a.downstream_interfaces !== undefined)
          return "Cannot set and unset downstream interfaces together.";
        a.downstream_interfaces = "";
        delete a.unset;
      }
      return multicastError(ctx, menu, a, op);
    },
    verify: async (a: Values, id: string, ctx: ToolContext) =>
      !(await verifyMulticast(
        ctx,
        `/${menu.slice(1).replaceAll("/", " ")}`,
        id,
        a,
        Array.isArray(a.unset) ? a.unset : [],
      )),
  };
}
