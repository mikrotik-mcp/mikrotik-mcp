/** MPLS & LDP & Traffic Engineering — `/mpls`. */
import type { TeMenu } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import ipaddr from "ipaddr.js";
import { scaledValue } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import {
  rowOperation,
  readRowValues,
  rowId,
  resolveSingleRowId,
  referenceCondition,
} from "./_row-operation";
import {
  isRouterOS6,
  ldpKeyVersionError,
  mappingDirection,
  mappingPaths,
  tePath,
  printWithRowIds,
} from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import {
  hostOrNetwork,
  scaledInteger,
  peerAddress,
  ldpTimers,
  mplsMtu,
  unsetProperties,
} from "../core/schema";

const LdpFamilies = z.enum(["ip", "ipv6", "ip,ipv6", "ipv6,ip"]);

const ldpKey = z
  .string()
  .min(1)
  .max(80)
  .refine(
    (value) => !value.includes("\0") && new TextEncoder().encode(value).length <= 80,
    "Supply an LDP key of at most 80 UTF-8 bytes without NUL.",
  )
  .describe(
    "TCP authentication key for RouterOS 7.26+. Both endpoints must match. Use a trusted client and transport.",
  );

async function ldpKeyError(
  input: Record<string, unknown>,
  _operation: string,
  ctx: { device?: string },
) {
  if (input.tcp_md5_key === undefined) return;
  return ldpKeyVersionError(ctx);
}

type MplsProperties = Record<string, string | number | boolean>;

/** Convert explicit hops to the canonical spelling and reject mixed address families. */
function explicitHops(value: string) {
  if (!value) return "";
  const result: string[] = [];
  let family: string | undefined;
  for (const item of value.split(",")) {
    const match = /^(.+)[/:](strict|loose)$/.exec(item);
    if (!match || !peerAddress.safeParse(match[1]).success) return;
    const ip = ipaddr.parse(match[1]!);
    if (family && family !== ip.kind()) return;
    family = ip.kind();
    result.push(`${ip.toString()}/${match[2]}`);
  }
  return result.join(",");
}

function bandwidthRange(value: string) {
  const parts = value.split("-");
  if (parts.length > 2) return;
  const min = scaledValue(parts[0]!.replace(/bps$/, ""));
  const max = parts[1] === undefined ? min : scaledValue(parts[1].replace(/bps$/, ""));
  if (!min || !max || min > max || max > 9223372036854775807n) return;
  return min === max ? String(min) : `${min}-${max}`;
}

export const teHops = z
  .string()
  .refine((v) => explicitHops(v) !== undefined)
  .describe(
    "Use comma-separated IP/strict or IP/loose hops of one address family. Empty text clears hops.",
  );
export const teRange = z
  .union([z.int().positive(), z.string()])
  .refine((v) => bandwidthRange(String(v)) !== undefined)
  .describe(
    "Supply a positive bit rate or min-max in whole bps through 9223372036854775807, e.g. 1Mbps-10Mbps.",
  );
const teThreshold = scaledInteger(0, 100);
export const teThresholds = z
  .string()
  .refine((v) => !v || v.split(",").every((x) => teThreshold.safeParse(x).success))
  .describe("Use comma-separated thresholds from 0 to 100 without a percent sign.");
export const tePathOnly = [
  "holding-priority",
  "setup-priority",
  "affinity-exclude",
  "affinity-include-all",
  "affinity-include-any",
  "record-route",
  "reoptimize-interval",
];

/** Resolve complete reference names before RouterOS can expand a prefix to an unintended path. */
export async function teField(
  ctx: ToolContext,
  cmd: Cmd,
  key: string,
  value: string,
  changes: MplsProperties,
  legacy: boolean,
) {
  if (key === "hops") {
    const hops = explicitHops(value)!;
    if (legacy && hops.includes(":")) return "Error: RouterOS 6 requires IPv4 hops.";
    cmd.set(key, legacy ? hops.replaceAll("/", ":") : hops);
    changes[key] = hops;
    return;
  }
  const parent =
    key === "interface"
      ? "/interface"
      : key === "vrf"
        ? "/ip vrf"
        : tePath("/mpls/traffic-eng/path", legacy);
  const items = key === "secondary-paths" ? (value ? value.split(",") : []) : [value];
  const ids: string[] = [],
    names: string[] = [];
  for (const item of items) {
    const byId = rowId.safeParse(item).success;
    const id = await resolveSingleRowId(
      parent,
      "name",
      byId ? undefined : item,
      byId ? item : undefined,
      ctx,
    );
    if (!id) return `Error: Supply an exact existing name or ID for ${key}.`;
    const name = byId
      ? (
          await executeMikrotikCommand(
            new Cmd(`:put [${parent} get`).set("number", id).raw("value-name=name]").build(),
            ctx,
          )
        ).trim()
      : item;
    if (
      !name ||
      looksLikeError(name) ||
      /[;\r\n]/.test(name) ||
      (key === "secondary-paths" && name.includes(","))
    )
      return `Error: Cannot verify ${key}.`;
    ids.push(id);
    names.push(name);
  }
  cmd.set(key, ids.join(","));
  changes[key] = names.join(",");
}

function teMatches(key: string, value: string, saved: string, legacy: boolean) {
  if (value === saved) return true;
  if (key === "hops") return explicitHops(saved.replaceAll(";", ",")) === value;
  if (key === "secondary-paths") return value.replaceAll(",", ";") === saved;
  if (key.endsWith("-thresholds")) {
    const requested = value.split(",").map((x) => Number(scaledValue(x)));
    if (legacy) requested.sort((a, b) => a - b);
    return requested.join(";") === saved;
  }
  if (key === "auto-bandwidth-range") return bandwidthRange(value) === bandwidthRange(saved);
  if (key === "to-address" || key === "from-address")
    return (
      ipaddr.isValid(value) &&
      ipaddr.isValid(saved) &&
      ipaddr.parse(value).toString() === ipaddr.parse(saved).toString()
    );
  if (key.endsWith("-interval") || key === "refresh-time" || key === "igp-flood-period") {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns === routerOSDurationNanos(saved);
  }
  if (
    [
      "bandwidth",
      "bandwidth-limit",
      "auto-bandwidth-reserve",
      "te-metric",
      "k-factor",
      "blockade-k-factor",
      "resource-class",
      "setup-priority",
      "holding-priority",
      "affinity-exclude",
      "affinity-include-all",
      "affinity-include-any",
    ].includes(key)
  )
    return String(scaledValue(value.replace(/(?:bps|%)$/, ""))) === saved;
  return false;
}

/** Distinguish a stored TE configuration from an accepted command or an active reservation. */
export async function verifyTe(
  ctx: ToolContext,
  menu: TeMenu,
  id: string,
  changes: MplsProperties,
  unset: string[] = [],
) {
  const legacy = await isRouterOS6(ctx);
  const path = tePath(menu, legacy);
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (changes.comment !== undefined)
    find.raw("and").raw(referenceCondition("comment", String(changes.comment)));
  const keys = [
    ...Object.keys(changes).filter((k) => k !== "comment" && k !== "copy-from"),
    ...unset,
  ];
  const values = await readRowValues(ctx, path, find, keys);
  const failed = keys.filter(
    (k, i) => !values || !teMatches(k, String(changes[k] ?? ""), values[i]!, legacy),
  );
  if (!values || failed.length)
    return `Error: MPLS TE settings unconfirmed${failed.length ? ` (${failed.join(", ")})` : ""}. Inspect the row before retrying.`;
}

/** Static labels accept special names and one more numeric value than the dynamic pool. */
export const mappingLabel = z
  .union([z.enum(["expl-null", "alert", "expl-null6", "impl-null"]), scaledInteger(16, 1048576)])
  .describe("Use expl-null, alert, expl-null6, impl-null or a whole label from 16 to 1048576.");

export const ldpAddress = z
  .union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
  .describe("Supply an IPv4 or IPv6 host or prefix.");
const mplsRulePaths = {
  "/mpls/ldp/accept-filter": "/mpls ldp accept-filter",
  "/mpls/ldp/advertise-filter": "/mpls ldp advertise-filter",
  "/mpls/mangle": "/mpls mangle",
} as const;
export function isMplsRule(menu: string): menu is keyof typeof mplsRulePaths {
  return Object.hasOwn(mplsRulePaths, menu);
}

/** Resolve named next hops before RouterOS can interpret an abbreviated interface name. */
export async function nextHopError(ctx: ToolContext, value: string) {
  const [host, iface, extra] = value.split("%");
  const address = z.union([z.ipv4(), z.ipv6()]).safeParse(host).success;
  if (address && iface === undefined) return;
  if (
    extra !== undefined ||
    (!address && iface !== undefined) ||
    !(await resolveSingleRowId("/interface", "name", iface ?? host, undefined, ctx))
  )
    return "Supply an IP address, an exact interface name or address%interface for nexthop.";
}

function mplsValue(key: string, value: string) {
  if (key === "label") return String(scaledValue(value) ?? value);
  if (key === "exp" || key === "chain")
    return [...new Set(value.split(/[,;]/).map((v) => v.trim()))].sort().join(",");
  if (["dst-address", "nexthop", "neighbor", "prefix"].includes(key) && value.includes(":")) {
    const host = value.split(/[/%]/)[0]!;
    if (ipaddr.IPv6.isValid(host))
      return ipaddr.IPv6.parse(host).toString() + value.slice(host.length);
  }
  return value;
}

/** Check the selected static row including cleared overrides, without reading dynamic bindings. */
export async function verifyMpls(
  ctx: ToolContext,
  menu: string,
  id: string,
  changes: MplsProperties,
  unset: string[] = [],
) {
  const direction = mappingDirection(menu);
  const legacy = await isRouterOS6(ctx);
  const path = direction
    ? mappingPaths[direction][legacy ? 1 : 0]
    : isMplsRule(menu)
      ? mplsRulePaths[menu]
      : undefined;
  if (!path) return "Error: Unknown MPLS menu.";
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (direction) find.raw("and !dynamic");
  if (changes.comment !== undefined)
    find.raw("and").raw(referenceCondition("comment", String(changes.comment)));
  const keys = [
    ...Object.keys(changes).filter((k) => !["comment", "copy-from", "place-before"].includes(k)),
    ...unset,
  ];
  const saved = await readRowValues(ctx, path, find, keys);
  if (saved && direction && rowId.safeParse(changes.vrf).success) {
    const index = keys.indexOf("vrf");
    const id = await resolveSingleRowId("/ip vrf", "name", saved[index], undefined, ctx);
    if (id?.toUpperCase() === String(changes.vrf).toUpperCase()) saved[index] = String(changes.vrf);
  }
  if (
    !saved ||
    keys.some((k, i) => {
      const value = String(changes[k] ?? "");
      if (legacy && (k === "prefix" || k === "dst-address") && z.ipv4().safeParse(value).success)
        return saved[i] !== `${value}/32`;
      return mplsValue(k, value) !== mplsValue(k, saved[i]!);
    })
  )
    return "Error: MPLS row settings unconfirmed. Read the row before retrying.";
}

export const mplsTools: ToolModule = [
  // ── MPLS Interfaces — `/mpls interface` ──────────────────────────────────
  defineTool({
    name: "list_mpls_interfaces",
    title: "List MPLS Interfaces",
    annotations: READ,
    description:
      "Lists MPLS-enabled interfaces and their MPLS MTU (`/mpls interface print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing MPLS interfaces");
      const result = await executeMikrotikCommand("/mpls interface print detail", ctx);
      return isEmpty(result) ? "No MPLS interfaces configured." : `MPLS INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_mpls_interface",
    title: "Add MPLS Interface",
    annotations: WRITE,
    description: "Enables MPLS on an interface (`/mpls interface add`) with a specified MPLS MTU.",
    inputSchema: {
      ...addSelectors,
      input: z.boolean().optional(),

      interface: z.string().describe("Interface name or 'all'"),
      mpls_mtu: mplsMtu
        .optional()
        .describe(
          "MPLS MTU in bytes, 512..65535 including labels. Defaults to 1508 or inherits the copied row.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding MPLS interface: interface=${a.interface}`);
      const cmd = new Cmd("/mpls interface add")
        .set("interface", a.interface)
        .opt("mpls-mtu", a.mpls_mtu ?? (a.copy_from ? undefined : 1508))
        .bool("input", a.input)
        .opt("comment", a.comment)
        .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined);
      if (a.place_before || a.copy_from) return addVerifiedRow("/mpls interface", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add MPLS interface: ${result}`;
      const details = await executeMikrotikCommand("/mpls interface print detail", ctx);
      return `MPLS interface added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_mpls_interface",
    title: "Remove MPLS Interface",
    annotations: DESTRUCTIVE,
    description: "Removes an MPLS interface entry (`/mpls interface remove [find interface=...]`).",
    inputSchema: { interface: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing MPLS interface: interface=${a.interface}`);
      const count = await executeMikrotikCommand(
        `/mpls interface print count-only where interface=${quoted(a.interface)}`,
        ctx,
      );
      if (count.trim() === "0") return `MPLS interface '${a.interface}' not found.`;
      const result = await executeMikrotikCommand(
        `/mpls interface remove [find interface=${quoted(a.interface)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove MPLS interface: ${result}`;
      return `MPLS interface '${a.interface}' removed successfully.`;
    },
  }),

  // ── MPLS LDP — `/mpls ldp` ───────────────────────────────────────────────
  defineTool({
    name: "list_mpls_ldp",
    title: "List MPLS LDP Instances, Interfaces & Neighbors",
    annotations: READ,
    description:
      "Inspects MPLS LDP configuration and live neighbor state (`/mpls ldp print detail`, " +
      "`/mpls ldp interface print`, `/mpls ldp neighbor print`).",
    inputSchema: {
      include_neighbors: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing MPLS LDP status");
      const instances = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? "/mpls ldp print" : "/mpls ldp print detail",
        ctx,
      );
      const ifaces = await executeMikrotikCommand("/mpls ldp interface print detail", ctx);
      const parts = [
        `MPLS LDP INSTANCES:\n\n${isEmpty(instances) ? "(none)" : instances}`,
        `MPLS LDP INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
      ];
      if (a.include_neighbors) {
        const neighbors = await executeMikrotikCommand("/mpls ldp neighbor print detail", ctx);
        parts.push(`MPLS LDP NEIGHBORS:\n\n${isEmpty(neighbors) ? "(none)" : neighbors}`);
      }
      return redactSecrets(parts.join("\n\n"));
    },
  }),

  defineTool({
    name: "create_mpls_ldp_instance",
    title: "Create MPLS LDP Instance",
    annotations: WRITE,
    description:
      "Creates an MPLS LDP instance (`/mpls ldp add`) on RouterOS v7 with LSR ID and transport addresses.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      tcp_md5_key: ldpKey.optional(),
      distribute_for_default: z.boolean().optional(),
      loop_detect: z.boolean().optional(),
      use_explicit_null: z.boolean().optional(),
      hop_limit: z.int().min(0).max(255).optional(),
      path_vector_limit: z.int().min(0).max(255).optional(),

      lsr_id: z.string().describe("LDP Router ID (typically loopback IPv4)"),
      transport_addresses: z.string().describe("Transport IP address(es), e.g. loopback IP"),
      af: LdpFamilies.optional().describe("LDP address families (afi)"),
      vrf: z.string().optional(),
      preferred_afi: z.enum(["ip", "ipv6"]).optional(),
      preferred_path: z.enum(["ip", "ipv6"]).optional().describe("Alias for preferred_afi"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.preferred_path && a.preferred_afi)
        return "Error: Supply only one preferred address family.";
      const invalid = await ldpKeyError(a, "add", ctx);
      if (invalid) return `Error: ${invalid}`;
      ctx.info(`Creating MPLS LDP instance: lsr_id=${a.lsr_id}`);
      const cmd = new Cmd("/mpls ldp add")
        .set("lsr-id", a.lsr_id)
        .set("transport-addresses", a.transport_addresses)
        .opt("afi", a.af ?? (a.copy_from ? undefined : "ip"))
        .opt("vrf", a.vrf)
        .opt("preferred-afi", a.preferred_afi ?? a.preferred_path)
        .opt("tcp-md5-key", a.tcp_md5_key)
        .bool("distribute-for-default", a.distribute_for_default)
        .bool("loop-detect", a.loop_detect)
        .bool("use-explicit-null", a.use_explicit_null)
        .opt("hop-limit", a.hop_limit)
        .opt("path-vector-limit", a.path_vector_limit)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from)
        return addVerifiedRow("/mpls ldp", cmd, ctx, a).catch(
          () => "Error: Copy unconfirmed. Check the table before retrying.",
        );
      const result = await executeMikrotikCommand(cmd.build(), ctx).catch((err: unknown) => {
        if (a.tcp_md5_key !== undefined) return;
        throw err;
      });
      if (result === undefined)
        return "Error: Creation unconfirmed. Inspect LDP instances before retrying.";
      if (looksLikeError(result) && a.tcp_md5_key !== undefined)
        return "Error: RouterOS rejected LDP instance creation.";
      if (looksLikeError(result))
        return `Failed to create MPLS LDP instance: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? "/mpls ldp print" : "/mpls ldp print detail",
        ctx,
      );
      return `MPLS LDP instance created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "add_mpls_ldp_interface",
    title: "Add MPLS LDP Interface",
    annotations: WRITE,
    description: "Adds an interface to LDP discovery (`/mpls ldp interface add`).",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      transport_addresses: z.string().trim().min(1).optional(),
      afi: LdpFamilies.optional(),

      interface: z.string().describe("Interface name"),
      accept_dynamic_neighbors: z.boolean().optional(),
      hello_interval: ldpTimers["hello-interval"].optional(),
      hold_time: ldpTimers["hold-time"].optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding MPLS LDP interface: interface=${a.interface}`);
      const cmd = new Cmd("/mpls ldp interface add")
        .set("interface", a.interface)
        .bool(
          "accept-dynamic-neighbors",
          a.accept_dynamic_neighbors ?? (a.copy_from ? undefined : true),
        )
        .opt("hello-interval", a.hello_interval)
        .opt("hold-time", a.hold_time)
        .opt("transport-addresses", a.transport_addresses)
        .opt("afi", a.afi)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/mpls ldp interface", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add MPLS LDP interface: ${result}`;
      const details = await executeMikrotikCommand("/mpls ldp interface print detail", ctx);
      return `MPLS LDP interface added successfully:\n\n${details}`;
    },
  }),

  // ── MPLS Forwarding & Bindings & Traffic Engineering ─────────────────────
  defineTool({
    name: "get_mpls_forwarding_table",
    title: "Get MPLS Forwarding Table & Label Bindings",
    annotations: READ,
    description:
      "Inspects the live MPLS label forwarding table (`/mpls forwarding-table print`), plus optional " +
      "local and remote LDP mappings with stable row IDs (bindings on RouterOS 6).",
    inputSchema: {
      dst_address_filter: z.string().optional().describe("Partial destination prefix match"),
      include_bindings: z
        .boolean()
        .default(false)
        .describe("Also include local and remote LDP bindings"),
    },
    async handler(a, ctx) {
      ctx.info("Getting MPLS forwarding table");
      const filters = a.dst_address_filter ? [`dst-address~${quoted(a.dst_address_filter)}`] : [];
      const ft = await executeMikrotikCommand(
        `/mpls forwarding-table print detail${whereClause(filters)}`,
        ctx,
      );
      if (!a.include_bindings) {
        return isEmpty(ft) ? "MPLS forwarding table is empty." : `MPLS FORWARDING TABLE:\n\n${ft}`;
      }
      const legacy = await isRouterOS6(ctx);
      const bindings = async (direction: keyof typeof mappingPaths) =>
        executeMikrotikCommand(
          await printWithRowIds(
            `${mappingPaths[direction][legacy ? 1 : 0]} print detail show-ids`,
            ctx,
          ),
          ctx,
        );
      const local = await bindings("local");
      const remote = await bindings("remote");
      if ([local, remote].some(looksLikeError))
        return "Error: Could not read MPLS bindings. Check MPLS support and access.";
      return [
        `MPLS FORWARDING TABLE:\n\n${isEmpty(ft) ? "(empty)" : ft}`,
        `MPLS LOCAL BINDINGS:\n\n${isEmpty(local) ? "(empty)" : local}`,
        `MPLS REMOTE BINDINGS:\n\n${isEmpty(remote) ? "(empty)" : remote}`,
      ].join("\n\n");
    },
  }),

  defineTool({
    name: "list_mpls_traffic_eng",
    title: "List MPLS Traffic Engineering Tunnels & Paths",
    annotations: READ,
    description:
      "List MPLS Traffic Engineering interfaces, tunnels and paths with stable IDs. RouterOS 6 uses /interface traffic-eng and /mpls traffic-eng tunnel-path.",
    async handler(_a, ctx) {
      ctx.info("Listing MPLS Traffic Engineering");
      const legacy = await isRouterOS6(ctx);
      const list = async (menu: TeMenu) =>
        executeMikrotikCommand(
          await printWithRowIds(`${tePath(menu, legacy)} print detail show-ids`, ctx),
          ctx,
        );
      const ifaces = await list("/mpls/traffic-eng/interface");
      const tunnels = await list("/mpls/traffic-eng/tunnel");
      const paths = await list("/mpls/traffic-eng/path");
      if ([ifaces, tunnels, paths].some((r) => looksLikeError(r)))
        return "Error: Could not read all MPLS TE tables. Check MPLS support and access.";
      return [
        `MPLS TE INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
        `MPLS TE TUNNELS:\n\n${isEmpty(tunnels) ? "(none)" : tunnels}`,
        `MPLS TE PATHS:\n\n${isEmpty(paths) ? "(none)" : paths}`,
      ].join("\n\n");
    },
  }),

  defineTool({
    name: "update_mpls_settings",
    title: "Update MPLS Settings",
    annotations: WRITE_IDEMPOTENT,
    description: "Updates global MPLS settings (`/mpls settings set`).",
    inputSchema: {
      dynamic_label_range: z.string().optional().describe("e.g. '16-1048575'"),
      propagate_ttl: z.boolean().optional(),
      allow_fast_path: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info("Updating /mpls settings");
      const menu = (await isRouterOS6(ctx)) ? "/mpls" : "/mpls settings";
      const base = `${menu} set`;
      const cmd = new Cmd(base)
        .opt("dynamic-label-range", a.dynamic_label_range)
        .bool("propagate-ttl", a.propagate_ttl)
        .bool("allow-fast-path", a.allow_fast_path)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update MPLS settings: ${result}`;
      const details = await executeMikrotikCommand(`${menu} print`, ctx);
      return `MPLS settings updated successfully:\n\n${details}`;
    },
  }),
  rowOperation({
    name: "manage_ldp_mapping",
    title: "Manage ldp mapping",
    path: "/mpls ldp",
    operation: "manage",
    description:
      "Manage static LDP mappings. Supply dst_address, label and a remote nexthop, or inherit fields with copy_from. RouterOS 7 can unset vrf and local dst-address. RouterOS 6 uses IPv4 bindings. Check forwarding separately.",
    managedUnset: ["vrf", "dst-address"],
    fields: {
      copy_from: addSelectors.copy_from,
      dst_address: ldpAddress.optional(),
      label: mappingLabel.optional(),
      nexthop: z.string().trim().min(1).optional(),
      vrf: z.string().trim().min(1).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    paths: mappingPaths,
    staticOnly: true,
    async validate(a, op, ctx) {
      const remote = a.direction === "remote";
      if (remote && Array.isArray(a.unset) && a.unset.some((k) => k !== "vrf"))
        return "Only local mappings may unset dst-address.";
      if (!remote && a.nexthop) return "Local mappings cannot set nexthop.";
      if (op === "add" && !a.copy_from) {
        if (!a.dst_address || a.label === undefined)
          return "Creation requires dst_address and label.";
        if (remote && !a.nexthop) return "Provide a remote nexthop.";
      }
      if (await isRouterOS6(ctx)) {
        if (
          a.vrf ||
          a.unset ||
          (a.dst_address !== undefined && !hostOrNetwork(4).safeParse(a.dst_address).success) ||
          (a.nexthop !== undefined && !z.ipv4().safeParse(a.nexthop).success)
        )
          return "RouterOS 6 bindings use IPv4 without vrf or unset.";
      } else if (typeof a.vrf === "string") {
        const byId = rowId.safeParse(a.vrf).success;
        if (
          !(await resolveSingleRowId(
            "/ip vrf",
            "name",
            byId ? undefined : a.vrf,
            byId ? a.vrf : undefined,
            ctx,
          ))
        )
          return "Supply the exact VRF name or ID.";
      }
      if (typeof a.nexthop === "string") return nextHopError(ctx, a.nexthop);
    },
    async verify(a, id, ctx) {
      const { direction, unset } = a;
      const changes: MplsProperties = {};
      for (const key of ["dst_address", "label", "nexthop", "vrf", "comment", "disabled"]) {
        const value = a[key];
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
          changes[key.replaceAll("_", "-")] = value;
      }
      return !(await verifyMpls(
        ctx,
        `/mpls/ldp/${String(direction)}-mapping`,
        id,
        changes,
        Array.isArray(unset) ? unset.map((k) => k.replaceAll("_", "-")) : [],
      ));
    },
  }),
  rowOperation({
    name: "set_mpls_ldp_key",
    title: "Set MPLS LDP instance authentication key",
    path: "/mpls ldp",
    operation: "set",
    description:
      "Set the TCP authentication key on one LDP instance by stable ID. This restarts the instance. Coordinate the change with peers first. Individual neighbor keys take precedence. Only row presence is verified.",
    fields: { tcp_md5_key: ldpKey },
    managedUnset: [],
    validate: ldpKeyError,
  }),
  rowOperation({
    name: "manage_ldp_neighbor",
    title: "Manage LDP neighbor",
    path: "/mpls ldp neighbor",
    operation: "manage",
    description:
      "Manage static LDP neighbors. Creation requires a transport address. Dynamic neighbors cannot be edited. Set accepts unset for send-targeted. To remove an override on RouterOS 7.26+, send only tcp-md5-key in unset on a disabled static neighbor. Check the inherited instance key before enabling. A TCP authentication key overrides the instance key. Changing it ends this session. Coordinate with the peer first.",
    managedUnset: ["send-targeted", "tcp-md5-key"],
    validate: ldpKeyError,
    fields: {
      copy_from: addSelectors.copy_from,
      tcp_md5_key: ldpKey.optional(),
      transport: z.string().trim().min(1).optional(),
      send_targeted: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    required: ["transport"],
    staticOnly: true,
  }),
];
