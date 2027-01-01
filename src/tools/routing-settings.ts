/** Routing settings — `/routing settings` (RouterOS v7). */
import { wholeMillisecondTimer } from "../core/schema";
import { routerOSVersion, isRouterOS7172 } from "../core/routeros-v6";
import { inspectFieldNames } from "./_checked-write";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, commandUnsupported, Cmd, quoted } from "../core/routeros";

const UNSUPPORTED =
  "Routing settings are not available on this device (requires RouterOS v7 with the routing package).";

const HASH_POLICY = ["l3", "l3-inner", "l4"] as const;

const chainName = z
  .string()
  .regex(/^[^,\p{Cc}]*$/u)
  .describe("Exact routing filter chain with an enabled rule. Empty text detaches it.");
const count = z.int().min(0).max(65535);
const routingOptions = {
  single_process: z
    .boolean()
    .describe("Combine routing processes. Reboot separately for this to take effect."),
  connected_in_chain: chainName,
  dynamic_in_chain: chainName,
  check_gateway_ping_count: count,
  check_gateway_ping_interval: wholeMillisecondTimer(100, 600000),
  check_gateway_ping_timeout: wholeMillisecondTimer(1, 1000),
  policy_rules: z
    .string()
    .min(1)
    .describe(
      "Complete ordered comma-separated decision chains. Omitting a chain removes it from the decision order.",
    ),
};
type Settings = Record<string, string | number | boolean>;
export const routingResetWarning =
  "Reset can replace the policy rule order and gateway timers. Omitted filter chains may persist. Supply empty text to detach them. Changing single-process requires a separate reboot.";

/** Check all global route policy inputs before changing any of the three routing menus. */
export async function prepareRoutingSettings(
  ctx: ToolContext,
  cmd: Cmd,
  changes: Settings,
  unset: string[] = [],
  reset = false,
) {
  const keys = Object.keys(changes);
  if (!keys.length && !unset.length && !reset) return "Error: Supply at least one property.";
  const all = [...keys, ...unset];
  if (new Set(all).size !== all.length)
    return "Error: Do not set and unset the same chain or repeat it.";
  for (const key of unset) {
    if (key !== "connected-in-chain" && key !== "dynamic-in-chain")
      return "Error: Only routing filter chains can be unset.";
    // CHR accepts !connected-in-chain and !dynamic-in-chain but retains their values.
    changes[key] = "";
  }
  for (const [key, value] of Object.entries(changes)) {
    const name = key.replaceAll("-", "_");
    if (key.includes("_") || !Object.hasOwn(routingOptions, name))
      return "Error: Unknown routing setting.";
    const schema = routingOptions[name as keyof typeof routingOptions];
    const parsed = schema.safeParse(
      schema === count && typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
    );
    if (!parsed.success)
      return `Error: Invalid ${key}. ${schema.description ?? "Use an integer from 0 to 65535."}`;
    changes[key] = parsed.data;
  }
  const version = await routerOSVersion(ctx.device);
  if (
    version?.major === 6 ||
    (isRouterOS7172(version) && (reset || all.some((k) => k !== "single-process")))
  )
    return "Error: Routing settings require RouterOS 7. On 7.17.2 only set single-process is available.";
  for (const key of ["connected-in-chain", "dynamic-in-chain"]) {
    const chain = changes[key];
    if (!chain) continue;
    const check = new Cmd("/routing filter rule print count-only where").raw(
      `([:tostr $chain]=${quoted(chain)}) and !disabled`,
    );
    if (!/^[1-9]\d*$/.test((await executeMikrotikCommand(check.build(), ctx)).trim()))
      return `Error: ${key} requires the exact name of a chain with an enabled rule. Filtering out connected routes can disconnect management.`;
  }
  if (typeof changes["policy-rules"] === "string") {
    const order = changes["policy-rules"].split(",").map((x) => x.trim());
    const available = await inspectFieldNames(
      "/routing settings set policy-rules=",
      ctx,
      new Set(order),
    ).catch(() => undefined);
    if (order.some((x) => !x || !available?.has(x)))
      return "Error: Use the complete names of existing policy chains in decision order.";
    changes["policy-rules"] = order.join(",");
  }
  for (const [key, value] of Object.entries(changes)) {
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
  }
}

/** Read one snapshot because print wraps policy rules and hides empty filter chains. */
export async function verifyRoutingSettings(ctx: ToolContext, changes: Settings) {
  const checks = Object.entries(changes).map(([key, v]) => {
    const saved = `($r->${quoted(key)})`;
    return key.endsWith("-interval") || key.endsWith("-timeout")
      ? `([:totime ${saved}]=[:totime ${quoted(v)}])`
      : `([:tostr ${saved}]=${quoted(key === "policy-rules" ? String(v).replaceAll(",", ";") : v)})`;
  });
  if (!checks.length)
    return "Reset accepted. Review the effective routing settings and filter chains.";
  const cmd = new Cmd(":local r [/routing settings get]; :put").raw(`(${checks.join(" and ")})`);
  if ((await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim() !== "true")
    return "Error: Routing settings unconfirmed. Check for partial changes before retrying.";
  return `Routing settings accepted and verified.${
    changes["single-process"] !== undefined ? " Reboot separately to apply single-process." : ""
  }`;
}

export const routingSettingsTools: ToolModule = [
  defineTool({
    name: "get_routing_settings",
    title: "Get Global Routing Settings",
    annotations: READ,
    description:
      "Reads global routing daemon settings (`/routing settings print`) on RouterOS v7 — " +
      "use get_ip_settings and get_ipv6_settings for the respective multipath policies. " +
      "For individual IPv4 route entries use list_routes; for IPv6 routes use list_ipv6_routes; " +
      "for policy-routing rules use list_routing_rules; for BGP peers use list_bgp_connections. " +
      "Returns all fields from /routing settings.",
    async handler(_a, ctx) {
      ctx.info("Getting routing settings");
      const result = await executeMikrotikCommand("/routing settings print", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No routing settings reported." : `ROUTING SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_routing_settings",
    title: "Update Global Routing Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Sets global routing settings on RouterOS v7 using the relevant IP and routing menus — " +
      "controls gateway checks, routing filter chains, policy order and multipath selection. Check that connected routes remain reachable. " +
      "`ipv4_multipath_hash_policy` and `ipv6_multipath_hash_policy` choose how equal-cost next-hops are selected: " +
      "`l3` = src/dst IP only, `l3-inner` = inner packet header for tunnelled traffic, `l4` = include L4 src/dst ports. " +
      "`ipv4_vrf_as_interface` exposes VRFs as interfaces to the rest of the config. " +
      "For modifying individual IPv4 route entries use update_route; " +
      "for policy-based routing rules use update_routing_rule. " +
      "Verifies each requested value. Changes across menus are sequential and may partially apply.",
    inputSchema: {
      ...z.object(routingOptions).partial().shape,
      unset: z
        .array(
          z.enum([
            "connected-in-chain",
            "dynamic-in-chain",
            "connected_in_chain",
            "dynamic_in_chain",
          ]),
        )
        .min(1)
        .optional()
        .describe("Detach filter chains."),
      ipv4_multipath_hash_policy: z.enum(HASH_POLICY).optional(),
      ipv6_multipath_hash_policy: z.enum(HASH_POLICY).optional(),
      ipv4_vrf_as_interface: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating routing settings");
      const changes = [
        ["/ip settings", "ipv4-multipath-hash-policy", a.ipv4_multipath_hash_policy],
        ["/ipv6 settings", "multipath-hash-policy", a.ipv6_multipath_hash_policy],
        [
          "/routing settings",
          "ipv4-vrf-as-interface",
          a.ipv4_vrf_as_interface === undefined
            ? undefined
            : a.ipv4_vrf_as_interface
              ? "yes"
              : "no",
        ],
      ] as const;
      const pending = changes.filter(([, , value]) => value !== undefined);
      const native: Settings = {};
      for (const key of Object.keys(routingOptions) as (keyof typeof routingOptions)[]) {
        const value = a[key];
        if (value !== undefined) native[key.replaceAll("_", "-")] = value;
      }
      const settings = new Cmd("/routing settings set");
      const writeNative = Object.keys(native).length || a.unset?.length;
      if (writeNative) {
        const error = await prepareRoutingSettings(
          ctx,
          settings,
          native,
          a.unset?.map((k: string) => k.replaceAll("_", "-")),
        );
        if (error) return error;
      } else if (!pending.length) return "No updates specified.";
      // Preflight every menu before changing any family.
      for (const [menu, key] of pending) {
        const current = await executeMikrotikCommand(new Cmd(menu).raw("print").build(), ctx);
        if (looksLikeError(current) && !commandUnsupported(current))
          return `Failed to update routing settings: ${current}`;
        if (!new RegExp(`^\\s*${key}:`, "m").test(current))
          return `Error: ${key} is not available on this device. No changes applied.`;
      }
      const verified: string[] = [];
      for (const [menu, key, value] of pending) {
        const result = await executeMikrotikCommand(
          new Cmd(menu).raw("set").set(key, value!).build(),
          ctx,
        );
        if (looksLikeError(result))
          return `Failed to update routing settings: ${result}. Check for partial changes.`;
        const details = await executeMikrotikCommand(new Cmd(menu).raw("print").build(), ctx);
        if (!new RegExp(`^\\s*${key}:\\s*${value}\\s*$`, "m").test(details))
          return `Error: Cannot verify ${key}. Check for partial changes.`;
        verified.push(`${menu} ${key}: ${value}`);
      }
      if (writeNative) {
        const result = await executeMikrotikCommand(settings.build(), ctx);
        if (looksLikeError(result))
          return "Error: Routing settings rejected. Check for partial changes.";
        const proof = await verifyRoutingSettings(ctx, native);
        if (proof.startsWith("Error:")) return proof;
        verified.push(proof);
      }
      return `Routing settings updated:\n\n${verified.join("\n")}`;
    },
  }),
];
