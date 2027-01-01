/** IPv6 Neighbor Discovery / Router Advertisements — `/ipv6 nd` and `/ipv6 nd prefix`. */
import {
  routerOSVersion,
  isRouterOS6Or7172,
  missingAddressFields,
  printWithRowIds,
} from "../core/routeros-v6";
import { hostOrNetwork, wholeSecondTimer } from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { ndPrintModes } from "../core/routeros-menus";
import { numeric } from "../core/address-interval";
import type { ToolContext } from "../core/context";
import {
  addressLiteral,
  canonicalAddress,
  getInterfaceAddress,
  removeInterfaceAddress,
  resolveAddressId,
  interfaceNameError,
  interfaceCondition,
  referenceCondition,
} from "./_row-operation";
import { bridgePrintInput, nativeFlag, printInventory, pushFlag } from "./_terse";
import { z } from "zod";
import { addVerifiedRow, addSelectors, addWithDetails } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { yesno, readBackUnavailable, looksLikeError, Cmd, quoted } from "../core/routeros";

const AdvertiseDns = z.union([z.boolean(), z.enum(["yes", "no", "self"])]);
const network = hostOrNetwork(6);
const Pref64 = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      value
        .split(",")
        .every(
          (prefix) => network.safeParse(prefix).success && /\/(32|40|48|56|64|96)$/.test(prefix),
        ),
    "Expected aligned IPv6 prefixes with length 32, 40, 48, 56, 64 or 96",
  )
  .describe("Comma-separated NAT64 networks with zero host bits. An empty string clears the list.");
const RaPreference = z.enum(["low", "medium", "high"]);

const ndMtu = z
  .union([z.literal("unspecified"), z.literal(0), z.number().int().min(1280).max(4294967295)])
  .describe("Link MTU from 1280 to 4294967295. Use unspecified or 0 to omit the option.");
const hopLimit = z
  .union([
    z.literal("unspecified"),
    z.number().int().min(0).max(255),
    z
      .string()
      .regex(/^\d+$/)
      .refine((v) => Number(v) <= 255),
  ])
  .describe("Hop limit 0..255 or unspecified.");
const raInterval = z
  .string()
  .refine((value) => {
    const parts = value.split("-");
    if (parts.length !== 2) return false;
    const [min, max] = parts.map(routerOSDurationNanos);
    return (
      min !== null &&
      max !== null &&
      min % 1000000000n === 0n &&
      max % 1000000000n === 0n &&
      min >= 3000000000n &&
      min <= 1250000000000n &&
      max >= 4000000000n &&
      max <= 1800000000000n &&
      4n * min <= 3n * max
    );
  }, "Specify whole seconds in min-max form. Min 3..1250, max 4..1800, min at most 75% of max.")
  .describe("Minimum-maximum RA interval, e.g. 3m20s-10m.");
const ndLifetime = wholeSecondTimer("infinity");
const ndPrefix = z.union([
  z
    .cidrv6()
    .refine((value) => network.safeParse(value).success, "Supply a network with zero host bits."),
  z.literal("none"),
]);
const ignoredOptions = "router-advertisement-ignored-options",
  routeDistance = "router-advertisement-route-distance";
const prefixDefaults = "/ipv6/nd/prefix/default",
  ndSettings = "/ipv6/nd/settings";

/** A row reset can enable a previously disabled advertisement or clear a proxy address. */
export const ndResets: Readonly<Record<string, { required: string[]; warning: string }>> = {
  "/ipv6/nd": {
    required: ["interface", "disabled"],
    warning:
      "Repeat interface and disabled. Reset can enable advertisements. Repeat dns and pref64 to keep them or supply empty strings to clear them. RouterOS 7.17.2 retains omitted lists.",
  },
  "/ipv6/nd/prefix": {
    required: ["interface", "prefix", "disabled"],
    warning:
      "Repeat interface, prefix and disabled. Reset can enable the advertisement or replace the prefix with ::/64. Repeat any 6to4 interface and lifetimes to keep them.",
  },
  "/ipv6/nd/proxy": {
    required: ["interface", "address", "disabled"],
    warning:
      "Repeat interface, address and disabled. Reset can enable the proxy and clear the address to ::.",
  },
  [prefixDefaults]: {
    required: [],
    warning: "Reset restores omitted lifetime and autoconfiguration defaults for dynamic prefixes.",
  },
  [ndSettings]: {
    required: [],
    warning:
      "Reset restores the route distance to 1 and clears ignored advertisement options when omitted.",
  },
};

/** The all-ones 32-bit lifetime is stored as infinity. */
function lifetime(value: string) {
  return value === "infinity" || routerOSDurationNanos(value) === 0xffff_ffffn * 1_000_000_000n
    ? "infinity"
    : value;
}

/** RouterOS prints a multiline option set. Read the stored flags and durations directly. */
export async function verifyNdSettings(
  ctx: ToolContext,
  menu: string,
  values: Record<string, string | number | boolean>,
  reset = false,
) {
  const defaults: Record<string, string | boolean | number> =
    menu === ndSettings
      ? { [routeDistance]: 1, [ignoredOptions]: "" }
      : {
          autonomous: true,
          "dhcp6-pd-preferred": false,
          "preferred-lifetime": "1w",
          "valid-lifetime": "4w2d",
        };
  const path = menu === ndSettings ? "/ipv6 nd settings" : "/ipv6 nd prefix default";
  const checks = [];
  for (const [key, fallback] of Object.entries(defaults)) {
    if (!reset && values[key] === undefined) continue;
    const value = String(values[key] ?? fallback);
    const get = new Cmd(`${path} get`).set("value-name", key);
    const actual = `[:tostr [${get.build()}]]`;
    if (key.endsWith("-lifetime") && lifetime(value) !== "infinity")
      checks.push(`([:totime ${actual}]=[:totime ${quoted(value)}])`);
    else {
      const expected =
        key === ignoredOptions
          ? [...new Set(value.split(",").map((s) => s.trim()))].sort().join(";")
          : key.endsWith("-lifetime")
            ? lifetime(value)
            : key === routeDistance
              ? String(Number(value))
              : value;
      checks.push(`(${actual}=${quoted(expected)})`);
    }
  }
  if (!checks.length) return false;
  const cmd = new Cmd(":put").raw(`(${checks.join(" && ")})`);
  return (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim() === "true";
}

const ndOptions = {
  pref64: Pref64.optional(),
  ra_interval: raInterval.optional(),
  ra_delay: wholeSecondTimer("3s").optional(),
  ra_lifetime: wholeSecondTimer("none")
    .refine(
      (v) => v === "none" || routerOSDurationNanos(v)! <= 9000000000000n,
      "RA lifetime cannot exceed 9000s.",
    )
    .optional(),
  ra_preference: RaPreference.optional(),
  hop_limit: hopLimit.optional(),
  mtu: ndMtu.optional(),
  reachable_time: wholeSecondTimer("unspecified")
    .refine(
      (v) => v === "unspecified" || routerOSDurationNanos(v)! <= 3600000000000n,
      "Reachable time cannot exceed 3600s.",
    )
    .optional(),
  retransmit_interval: wholeSecondTimer("unspecified").optional(),
  managed_address_configuration: z.boolean().optional(),
  other_configuration: z.boolean().optional(),
  advertise_dns: AdvertiseDns.optional(),
  advertise_mac_address: z.boolean().optional(),
  dns: z
    .string()
    .refine(
      (v) => v === "" || v.split(",").every((address) => z.ipv6().safeParse(address).success),
      "Expected a comma-separated IPv6 list.",
    )
    .optional()
    .describe("RDNSS servers. An empty string clears the list."),
  comment: z
    .string()
    .optional()
    .describe(
      "Omit on RouterOS 6, 7.17.2, 7.25.3 and 7.26rc4. These builds ignore ND interface comments.",
    ),
  disabled: z.boolean().optional(),
};
function ndCommand(
  path: "/ipv6 nd add" | "/ipv6 nd set",
  a: z.infer<z.ZodObject<typeof ndOptions>> & { interface?: string },
) {
  const cmd = new Cmd(path)
    .opt("interface", a.interface)
    .opt("ra-interval", a.ra_interval)
    .opt("ra-delay", a.ra_delay)
    .opt("ra-lifetime", a.ra_lifetime)
    .opt("ra-preference", a.ra_preference)
    .opt("hop-limit", a.hop_limit)
    .opt("mtu", a.mtu)
    .opt("reachable-time", a.reachable_time)
    .opt("retransmit-interval", a.retransmit_interval)
    .bool("managed-address-configuration", a.managed_address_configuration)
    .bool("other-configuration", a.other_configuration)
    .opt(
      "advertise-dns",
      typeof a.advertise_dns === "boolean" ? yesno(a.advertise_dns) : a.advertise_dns,
    )
    .bool("advertise-mac-address", a.advertise_mac_address)
    .opt("comment", a.comment)
    .bool("disabled", a.disabled);
  if (a.pref64 !== undefined) cmd.set("pref64", a.pref64);
  if (a.dns !== undefined) cmd.set("dns", a.dns);
  return cmd;
}

const ndList = {
  print_mode: z
    .enum(ndPrintModes)
    .optional()
    .describe("Native layout. Terse is limited to 100 rows and 16 KiB."),
  show_ids: bridgePrintInput.show_ids,
  interface_filter: z.string().min(1).optional().describe("Exact interface name."),
  disabled: nativeFlag,
  invalid: nativeFlag,
};

/** Validate the same timer and interface rules on dedicated commands and generic edits or resets. */
async function ndWriteError(ctx: ToolContext, menu: string, values: Record<string, unknown>) {
  const config = menu === "/ipv6/nd";
  const prefix = menu === "/ipv6/nd/prefix";
  const defaults = menu === "/ipv6/nd/prefix/default";
  if (
    !config &&
    !prefix &&
    !defaults &&
    menu !== ndSettings &&
    menu !== "/ipv6/nd/proxy" &&
    menu !== "/ipv6/neighbor"
  )
    return;
  const version = await routerOSVersion(ctx.device);
  if ((menu === ndSettings || menu === "/ipv6/nd/proxy") && isRouterOS6Or7172(version))
    return `Error: This RouterOS version lacks ${menu}.`;
  if (prefix && values.prefix === "none" && isRouterOS6Or7172(version))
    return "Error: This RouterOS version lacks prefix=none.";
  if (menu === ndSettings) {
    const ignored = values.router_advertisement_ignored_options;
    if (
      ignored !== undefined &&
      (typeof ignored !== "string" ||
        (ignored !== "" && ignored.split(",").some((s) => !["dns", "mtu"].includes(s.trim()))))
    )
      return "Error: Use dns, mtu, both comma-separated or an empty string for router-advertisement-ignored-options.";
  }
  if (
    menu === "/ipv6/nd/proxy" &&
    values.address !== undefined &&
    !z.ipv6().safeParse(values.address).success
  )
    return "Error: Supply one IPv6 proxy address without a prefix length.";
  const missing = missingAddressFields(menu, version).find(
    (field) => values[field.replaceAll("-", "_")] !== undefined,
  );
  if (missing) return `Error: This RouterOS version lacks ${missing} on ${menu}.`;
  if (prefix && values.comment && version?.major === 6)
    return "Error: RouterOS 6 ignores IPv6 ND prefix comments. Omit comment.";
  if (config) {
    if (values.advertise_dns === "self" && isRouterOS6Or7172(version))
      return "Error: This RouterOS version accepts only yes or no for advertise_dns.";
    if (values.comment) {
      if (
        isRouterOS6Or7172(version) ||
        version?.raw === "7.26rc4" ||
        (version?.major === 7 && version.minor === 25 && version.patch === 3)
      )
        return "Error: This RouterOS version ignores IPv6 ND interface comments. Omit comment.";
    }
    const interval = values.ra_interval,
      lifetime = values.ra_lifetime;
    if (values.advertise_dns === "self" && values.dns)
      return "Error: Clear explicit DNS servers before advertising self.";
    if (typeof interval === "string" && typeof lifetime === "string" && lifetime !== "none") {
      const max = routerOSDurationNanos(interval.split("-")[1] ?? "");
      const seconds = routerOSDurationNanos(lifetime);
      if (max && seconds && seconds < max)
        return "Error: Nonzero RA lifetime must cover the maximum RA interval.";
    }
  }
  if (prefix || defaults) {
    const { valid_lifetime: valid, preferred_lifetime: preferred } = values;
    if (
      typeof valid === "string" &&
      typeof preferred === "string" &&
      lifetime(valid) !== "infinity" &&
      (lifetime(preferred) === "infinity" ||
        routerOSDurationNanos(preferred)! > routerOSDurationNanos(valid)!)
    )
      return "Error: Preferred lifetime cannot exceed valid lifetime.";
    const base = values.six_to_four_interface;
    if (typeof base === "string" && base !== "none") {
      if (
        typeof values.prefix === "string" &&
        values.prefix !== "none" &&
        numeric(values.prefix.split("/")[0]) >> 80n
      )
        return "Error: A 6to4 prefix must have zeroes in the first 48 bits.";
      const error = await interfaceNameError(ctx, base);
      if (error) return error;
    }
  }
  if (values.interface !== undefined && !(config && values.interface === "all")) {
    if (typeof values.interface !== "string") return "Error: Supply the complete interface name.";
    return interfaceNameError(ctx, values.interface);
  }
}

/** Map native property names to the same checks as dedicated ND tools. */
export function ndFields(values: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field === "6to4-interface" ? "six_to_four_interface" : field.replaceAll("-", "_"),
      value,
    ]),
  );
}

/** Generic RouterOS properties use CLI names and can carry numeric fields as text. */
export async function checkNdProperties(
  ctx: ToolContext,
  menu: string,
  values: Record<string, unknown>,
) {
  const fields = ndFields(values);
  if (menu === "/ipv6/nd") {
    if (typeof fields.mtu === "string" && /^\d+$/.test(fields.mtu)) fields.mtu = Number(fields.mtu);
    const parsed = z.object(ndOptions).safeParse(fields);
    if (!parsed.success)
      return `Error: Invalid ND property ${String(parsed.error.issues[0]?.path[0])}.`;
  } else if (menu === "/ipv6/nd/prefix" || menu === "/ipv6/nd/prefix/default") {
    if (fields.prefix !== undefined && !ndPrefix.safeParse(fields.prefix).success)
      return "Error: Supply an aligned IPv6 prefix or none.";
    for (const key of ["preferred_lifetime", "valid_lifetime"]) {
      if (fields[key] !== undefined && !ndLifetime.safeParse(fields[key]).success)
        return "Error: Supply whole seconds or infinity.";
    }
  }
  return ndWriteError(ctx, menu, fields);
}

type Advertisement = z.infer<z.ZodObject<typeof ndOptions>>;

/** RouterOS renders the two ends of an RA interval as compact minutes and seconds. */
function intervalPart(value: string) {
  const seconds = Number(routerOSDurationNanos(value)! / 1000000000n);
  return (
    (seconds >= 60 ? `${Math.floor(seconds / 60)}m` : "") + (seconds % 60 ? `${seconds % 60}s` : "")
  );
}

/** Confirm requested options on the same row, including cleared lists and omitted RA options. */
function matchAdvertisement(cmd: Cmd, input: Advertisement) {
  for (const key of [
    "advertise_mac_address",
    "managed_address_configuration",
    "other_configuration",
  ] as const)
    if (input[key] !== undefined) cmd.raw("and").switch(key.replaceAll("_", "-"), input[key]);
  const dns = input.advertise_dns;
  if (dns !== undefined) {
    const mode = typeof dns === "boolean" ? yesno(dns) : dns;
    cmd
      .raw("and")
      .raw(
        mode === "self"
          ? '([:tostr $"advertise-dns"]="self")'
          : `([:tostr $"advertise-dns"]=${quoted(mode)} or [:tostr $"advertise-dns"]=${quoted(String(mode === "yes"))})`,
      );
  }
  for (const key of [
    "ra_interval",
    "ra_preference",
    "mtu",
    "hop_limit",
    "dns",
    "pref64",
  ] as const) {
    const value = input[key];
    if (value === undefined) continue;
    let saved = String(value).trim();
    if (key === "ra_interval") saved = saved.split("-").map(intervalPart).join("-");
    if (key === "dns" || key === "pref64") saved = saved.split(",").map(canonicalAddress).join(";");
    if (key === "mtu" || key === "hop_limit") saved = String(Number(value) || "unspecified");
    cmd.raw("and").raw(`([:tostr $"${key.replace("_", "-")}"]=${quoted(saved)})`);
  }
  for (const key of ["ra_delay", "ra_lifetime", "reachable_time", "retransmit_interval"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const field = key.replace("_", "-");
    const nanos = routerOSDurationNanos(value);
    cmd
      .raw("and")
      .raw(
        nanos === null || (nanos === 0n && key !== "ra_delay")
          ? `([:tostr $"${field}"]=${quoted(key === "ra_lifetime" ? "none" : "unspecified")})`
          : `([:totime $"${field}"]=[:totime ${quoted(`${nanos / 1000000000n}s`)}])`,
      );
  }
}

function matchNdRow(
  cmd: Cmd,
  input: Advertisement & {
    interface?: string;
    six_to_four_interface?: string;
    prefix?: string;
    address?: string;
    on_link?: boolean;
    dhcp6_pd_preferred?: boolean;
    autonomous?: boolean;
    valid_lifetime?: string;
    preferred_lifetime?: string;
  },
) {
  if (input.interface) cmd.raw("and").raw(interfaceCondition(input.interface));
  if (input.comment !== undefined) cmd.raw("and").raw(referenceCondition("comment", input.comment));
  matchAdvertisement(cmd, input);
  if (input.prefix) cmd.raw("and").raw(`prefix=${addressLiteral(input.prefix)}`);
  if (input.address) cmd.raw("and").raw(`address=${addressLiteral(input.address)}`);

  for (const key of ["on_link", "autonomous", "dhcp6_pd_preferred"] as const)
    if (input[key] !== undefined) cmd.raw("and").switch(key.replaceAll("_", "-"), input[key]);
  for (const key of ["valid_lifetime", "preferred_lifetime"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const field = key.replace("_", "-");
    cmd
      .raw("and")
      .raw(
        lifetime(value) === "infinity"
          ? `${field}=infinity`
          : `([:totime $"${field}"]=[:totime ${quoted(value)}])`,
      );
  }
  if (input.six_to_four_interface)
    cmd.raw("and").raw(referenceCondition("6to4-interface", input.six_to_four_interface));
  if (input.disabled !== undefined) cmd.raw("and").switch("disabled", input.disabled);
}

/** Match the selected row and each requested ND field after a write. */
export async function verifyNdRow(
  ctx: ToolContext,
  menu: string,
  id: string,
  input: Parameters<typeof matchNdRow>[1],
) {
  const check = new Cmd(`${menu} print count-only where`).set(".id", id);
  matchNdRow(check, input);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: ND destination unconfirmed. Verify state before retrying.";
}

export const ipv6NdTools: ToolModule = [
  // ── ND interface configuration ──────────────────────────────────────────────
  defineTool({
    name: "add_ipv6_nd",
    title: "Add IPv6 ND Interface Configuration",
    annotations: WRITE,
    description:
      "Create an IPv6 Neighbor Discovery / Router Advertisement interface entry (`/ipv6 nd`) — " +
      "controls RA emission (intervals, lifetime, preference), M/O DHCPv6 flags, hop limit, " +
      "MTU, reachable/retransmit timers, and DNS/MAC advertisement for a specific interface. " +
      "Use when a new interface needs its own ND settings distinct from the global 'all' entry; " +
      "to change an existing entry (including 'all') use update_ipv6_nd. " +
      "To advertise IPv6 prefixes via RA, use add_ipv6_nd_prefix. " +
      "Returns the created entry's full detail including its `.id`.\n\n" +
      "Notes:\n" +
      "    managed_address_configuration (M flag): tell hosts to use DHCPv6 for addresses.\n" +
      "    other_configuration (O flag): tell hosts to use DHCPv6 for other info (e.g. DNS).\n" +
      "    ra_interval: min-max range, e.g. '3m20s-10m'.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      interface: z.string().min(1),
      ...ndOptions,
    },
    async handler(a, ctx) {
      ctx.info(`Adding IPv6 ND config: interface=${a.interface}`);
      const error = await ndWriteError(ctx, "/ipv6/nd", a);
      if (error) return error;
      const cmd = ndCommand("/ipv6 nd add", a);
      if (a.copy_from)
        return addVerifiedRow("/ipv6 nd", cmd, ctx, a, async (id) =>
          verifyNdRow(ctx, "/ipv6 nd", id, a),
        );
      return addWithDetails("/ipv6 nd", cmd, "IPv6 ND config", ctx, (read) => matchNdRow(read, a));
    },
  }),

  defineTool({
    name: "list_ipv6_nd",
    title: "List IPv6 ND Interface Configurations",
    annotations: READ,
    description:
      "List all per-interface IPv6 Neighbor Discovery / Router Advertisement configurations " +
      "(`/ipv6 nd print`) — shows RA intervals, M/O DHCPv6 flags, hop-limit, MTU, and " +
      "enabled state for each interface entry including the global 'all'. " +
      "To view the prefixes those RAs advertise, use list_ipv6_nd_prefixes. " +
      "Use show_ids for row IDs and interface_filter for the exact link. Filter by default, RA preference, advertisements or DHCPv6 flags. " +
      "Returns all matching entries; use get_ipv6_nd for full detail on a single entry.",
    inputSchema: {
      ...ndList,
      disabled_only: z.boolean().default(false),
      default: nativeFlag,
      ra_preference: RaPreference.optional(),
      advertise_dns: z.enum(["yes", "no", "self"]).optional(),
      advertise_mac_address: nativeFlag,
      managed_address_configuration: nativeFlag,
      other_configuration: nativeFlag,
    },
    async handler(a, ctx) {
      const filters: string[] = [];
      if (a.interface_filter) filters.push(interfaceCondition(a.interface_filter));
      pushFlag(filters, "invalid", a.invalid);
      if (a.disabled_only && a.disabled !== undefined)
        return "Error: Choose disabled or disabled_only.";
      if (a.advertise_dns === "self" || a.ra_preference) {
        const version = await routerOSVersion(ctx.device);
        if (a.advertise_dns === "self" && isRouterOS6Or7172(version))
          return "Error: This RouterOS version accepts only yes or no for advertise_dns.";
        if (a.ra_preference && version?.major === 6)
          return "Error: RouterOS 6 lacks ra-preference.";
      }
      if (a.advertise_dns) filters.push(`advertise-dns=${quoted(a.advertise_dns)}`);
      if (a.ra_preference) filters.push(`ra-preference=${quoted(a.ra_preference)}`);
      pushFlag(filters, "disabled", a.disabled_only ? "yes" : a.disabled);
      for (const field of [
        "default",
        "advertise_mac_address",
        "managed_address_configuration",
        "other_configuration",
      ] as const)
        pushFlag(filters, field.replaceAll("_", "-"), a[field]);
      return printInventory("/ipv6 nd", filters, a, ctx);
    },
  }),

  defineTool({
    name: "get_ipv6_nd",
    title: "Get IPv6 ND Interface Configuration",
    annotations: READ,
    description:
      "Fetch full detail of a single IPv6 Neighbor Discovery interface configuration " +
      "(`/ipv6 nd print detail`) by RouterOS `.id` (e.g. '*1') or interface name — " +
      "requires one matching row. Use show_ids on the list if a name is ambiguous. " +
      "For a summary table of all interfaces use list_ipv6_nd. " +
      "For advertised prefix entries use list_ipv6_nd_prefixes. " +
      "Returns all RA parameters for the matched entry, or a not-found message.",
    inputSchema: {
      nd_id: z.string().describe("RouterOS .id (e.g. '*1') or the interface name"),
    },
    async handler(a, ctx) {
      return getInterfaceAddress("/ipv6 nd", a.nd_id, ctx);
    },
  }),

  defineTool({
    name: "update_ipv6_nd",
    title: "Update IPv6 ND Interface Configuration",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify an existing IPv6 Neighbor Discovery / Router Advertisement configuration " +
      "(`/ipv6 nd set`) by interface name (e.g. 'all', 'ether1') or `.id` — " +
      "use this to tune the global 'all' entry or any per-interface override. " +
      "Select one stable ID or unique full interface name. Check all matches before a change. " +
      "For adding a brand-new interface entry use add_ipv6_nd. " +
      "For changes to advertised prefixes use add_ipv6_nd_prefix or remove_ipv6_nd_prefix. " +
      "Returns the updated entry's full detail.",
    inputSchema: {
      interface: z.string().trim().min(1).optional(),
      nd_id: z.string().min(1).describe("Stable .id or unique full interface name, including all."),
      unset: z
        .array(z.enum(["dns", "pref64", "comment"]))
        .optional()
        .describe(
          "Clear DNS servers, NAT64 prefixes or comment. Use unspecified to clear MTU and hop limit.",
        ),
      ...ndOptions,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IPv6 ND config: nd_id=${a.nd_id}`);
      if (
        a.unset &&
        (new Set(a.unset).size !== a.unset.length ||
          a.unset.some((key: string) => a[key] !== undefined))
      )
        return "Error: Do not repeat a field or both set and clear it.";
      // RouterOS 7.17.2 rejects !dns and !pref64 but accepts explicit empty lists.
      const fields = {
        ...a,
        ...Object.fromEntries((a.unset ?? []).map((key: string) => [key, ""])),
      };
      const base = "/ipv6 nd set";
      const cmd = ndCommand(base, fields);
      const built = cmd.build();
      if (built === base) return "No updates specified.";

      const id = await resolveAddressId("/ipv6 nd", a.nd_id, ctx);
      if (!id)
        return "Error: IPv6 ND config not found or ambiguous. List rows with show_ids and use a stable .id.";
      const error = await ndWriteError(ctx, "/ipv6/nd", fields);
      if (error) return error;
      const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
      if (looksLikeError(result)) return `Failed to update IPv6 ND config: ${result}`;
      const read = new Cmd("/ipv6 nd print detail show-ids where").set(".id", id);
      matchNdRow(read, fields);
      const details = await executeMikrotikCommand(
        await printWithRowIds(read.build(), ctx),
        ctx,
      ).catch(() => "");
      if (
        readBackUnavailable(details) ||
        details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
      )
        return "Error: IPv6 ND update unverified. Inspect the row before retrying.";
      return `IPv6 ND config updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ipv6_nd",
    title: "Remove IPv6 ND Interface Configuration",
    annotations: DESTRUCTIVE,
    description:
      "Delete a per-interface IPv6 Neighbor Discovery configuration entry " +
      "(`/ipv6 nd remove`) by interface name or `.id` — the `.id` is obtained from list_ipv6_nd. " +
      "The built-in 'all' entry cannot be removed; to disable it use update_ipv6_nd with disabled=true. " +
      "For removing advertised prefix entries use remove_ipv6_nd_prefix. " +
      "Requires one unique match and verifies removal by ID.",
    inputSchema: {
      nd_id: z.string().describe("Interface name or '.id'"),
    },
    async handler(a, ctx) {
      return removeInterfaceAddress("/ipv6 nd", a.nd_id, ctx);
    },
  }),

  // ── ND advertised prefixes ──────────────────────────────────────────────────
  defineTool({
    name: "add_ipv6_nd_prefix",
    title: "Add IPv6 ND Advertised Prefix",
    annotations: WRITE,
    description:
      "Add an IPv6 prefix to the Router Advertisement prefix list (`/ipv6 nd prefix add`) — " +
      "announces the prefix in RA messages so hosts can perform SLAAC (autonomous=true, the A flag) " +
      "or learn the on-link prefix. " +
      "This is distinct from ND interface settings (add_ipv6_nd) which control RA timing and M/O flags; " +
      "this tool controls WHAT prefix is carried inside those RAs. " +
      "To list existing advertised prefixes use list_ipv6_nd_prefixes. " +
      "Returns the added prefix's detail including its `.id`.\n\n" +
      "Notes:\n" +
      "    autonomous: allow hosts to auto-configure addresses from this prefix (SLAAC, the A flag).\n" +
      "    prefix format: e.g. '2001:db8:1::/64'.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      six_to_four_interface: z.string().trim().min(1).optional(),
      on_link: z.boolean().optional(),
      dhcp6_pd_preferred: z.boolean().optional(),

      prefix: ndPrefix
        .optional()
        .describe(
          "Aligned IPv6 prefix or none for options only on supported routers. Omit to inherit or default to ::/64.",
        ),
      interface: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Required unless inherited via copy_from."),
      valid_lifetime: ndLifetime.optional(),
      preferred_lifetime: ndLifetime.optional(),
      autonomous: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (!a.interface && !a.copy_from)
        return "Error: Supply the advertising interface or a copy source.";
      ctx.info(`Adding IPv6 ND prefix: prefix=${a.prefix}`);
      const error = await ndWriteError(ctx, "/ipv6/nd/prefix", a);
      if (error) return error;
      const builder = new Cmd("/ipv6 nd prefix add")
        .opt("prefix", a.prefix)
        .opt("interface", a.interface)
        .opt("valid-lifetime", a.valid_lifetime)
        .opt("preferred-lifetime", a.preferred_lifetime)
        .opt("6to4-interface", a.six_to_four_interface)
        .bool("on-link", a.on_link)
        .bool("dhcp6-pd-preferred", a.dhcp6_pd_preferred)
        .bool("autonomous", a.autonomous)
        .opt("comment", a.comment)
        .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined);
      if (a.copy_from || !a.prefix)
        return addVerifiedRow("/ipv6 nd prefix", builder, ctx, a, async (id) =>
          verifyNdRow(ctx, "/ipv6 nd prefix", id, a),
        );
      return addWithDetails("/ipv6 nd prefix", builder, "IPv6 ND prefix", ctx, (read) =>
        matchNdRow(read, a),
      );
    },
  }),

  defineTool({
    name: "list_ipv6_nd_prefixes",
    title: "List IPv6 ND Advertised Prefixes",
    annotations: READ,
    description:
      "List all IPv6 prefixes advertised in Router Advertisement messages (`/ipv6 nd prefix print`) — " +
      "shows each prefix, its interface, valid/preferred lifetimes, and autonomous (SLAAC A-flag) status. " +
      "To see ND interface settings (RA intervals, M/O flags) rather than the advertised prefixes, " +
      "use list_ipv6_nd. " +
      "Use show_ids for row IDs. Match the exact interface, 6to4 source, prefix or advertisement flags. " +
      "Returns all matching entries; use the `.id` values with remove_ipv6_nd_prefix.",
    inputSchema: {
      ...ndList,
      six_to_four_interface: z
        .string()
        .min(1)
        .optional()
        .describe("Exact source interface or none."),
      prefix_filter: z.string().optional().describe("RouterOS prefix pattern. Omit exact_prefix."),
      exact_prefix: ndPrefix.optional(),
      dynamic_only: z.boolean().default(false),
      dynamic: nativeFlag,
      on_link: nativeFlag,
      autonomous: nativeFlag,
      dhcp6_pd_preferred: nativeFlag,
    },
    async handler(a, ctx) {
      const filters: string[] = [];
      if (a.interface_filter) filters.push(interfaceCondition(a.interface_filter));
      pushFlag(filters, "invalid", a.invalid);
      if (a.prefix_filter && a.exact_prefix) return "Error: Choose exact_prefix or prefix_filter.";
      if (a.exact_prefix === "none" && isRouterOS6Or7172(await routerOSVersion(ctx.device)))
        return "Error: This RouterOS version lacks prefix=none.";
      if (a.dynamic_only && a.dynamic !== undefined)
        return "Error: Choose dynamic or dynamic_only.";
      if (
        a.dhcp6_pd_preferred !== undefined &&
        isRouterOS6Or7172(await routerOSVersion(ctx.device))
      )
        return "Error: This RouterOS version lacks dhcp6-pd-preferred.";
      if (a.six_to_four_interface)
        filters.push(referenceCondition("6to4-interface", a.six_to_four_interface));
      if (a.prefix_filter) filters.push(`prefix~${quoted(a.prefix_filter)}`);
      if (a.exact_prefix) filters.push(`prefix=${addressLiteral(a.exact_prefix)}`);
      pushFlag(filters, "dynamic", a.dynamic_only ? "yes" : a.dynamic);
      for (const field of ["disabled", "on_link", "autonomous", "dhcp6_pd_preferred"] as const)
        pushFlag(filters, field.replaceAll("_", "-"), a[field]);
      return printInventory("/ipv6 nd prefix", filters, a, ctx);
    },
  }),

  defineTool({
    name: "remove_ipv6_nd_prefix",
    title: "Remove IPv6 ND Advertised Prefix",
    annotations: DESTRUCTIVE,
    description:
      "Delete an IPv6 ND advertised prefix entry (`/ipv6 nd prefix remove`) by RouterOS `.id` " +
      "(e.g. '*1') or prefix value (e.g. '2001:db8:1::/64') — the `.id` is obtained from " +
      "list_ipv6_nd_prefixes. Use interface if a prefix appears on several links. " +
      "To remove the ND interface configuration (not a prefix) use remove_ipv6_nd. " +
      "Requires one match and verifies removal by ID.",
    inputSchema: {
      interface: z
        .string()
        .min(1)
        .optional()
        .describe("Exact advertising interface to disambiguate a prefix."),
      prefix_id: z.string().describe("RouterOS .id (e.g. '*1') or the prefix"),
    },
    async handler(a, ctx) {
      return removeInterfaceAddress("/ipv6 nd prefix", a.prefix_id, ctx, a.interface);
    },
  }),
];
