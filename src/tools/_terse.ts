import { inspectFieldNames } from "./_checked-write";
import {
  interfaceCondition,
  addressLiteral,
  referenceCondition,
  listCondition,
} from "./_row-operation";
import { z } from "zod";
import { vlanId, dhcpClientWireStatus } from "../core/schema";
import { containerColumns } from "./_container-safety";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, hasConsoleError, isEmpty, whereClause, quoted, quoteValue } from "../core/routeros";
import {
  isRouterOS6,
  legacyPrint,
  routerOSVersion,
  printWithRowIds,
  missingAddressFields,
  isRouterOS6Or7172,
} from "../core/routeros-v6";
import {
  tableQueryFields,
  dhcpPrintModes,
  nativePrintModes,
  routePrintModes,
  bridgePortPrintModes,
} from "../core/routeros-menus";
import { redactSecrets } from "../utils";
import { redactContainerText } from "../utils/container-redaction";

const inventoryLabels = {
  "/interface": "interfaces",
  "/queue type": "queue types",
  "/interface list": "interface lists",
  "/interface list member": "interface list members",
  "/interface bridge": "bridges",
  "/interface bridge port": "bridge ports",
  "/interface bridge vlan": "bridge VLANs",
  "/interface bridge host": "bridge hosts",
  "/interface bridge mdb": "bridge multicast database",
  "/interface vlan": "VLAN interfaces",
  "/ip pool": "IP pools",
  "/ipv6 pool": "IPv6 pools",
  "/ip pool used": "used IP pool addresses",
  "/ipv6 pool used": "IPv6 pool usage",
  "/ip address": "IP addresses",
  "/ipv6 address": "IPv6 addresses",
  "/ipv6 nd": "IPv6 ND configs",
  "/ipv6 nd prefix": "IPv6 ND prefixes",
  "/ipv6 neighbor": "IPv6 neighbors",
  "/ip route": "routes",
  "/ipv6 route": "IPv6 routes",
} as const;

export const bridgePrintInput = {
  print_mode: z
    .enum(nativePrintModes)
    .optional()
    .describe("Native layout. Terse is limited to 100 rows and 16 KiB."),
  show_ids: z
    .boolean()
    .optional()
    .describe("Include RouterOS IDs except in value-list, which omits them."),
  disabled_only: z.boolean().optional(),
};

export const bridgeMemberInput = {
  ...bridgePrintInput,
  bridge_filter: z.string().optional().describe("Exact bridge name"),
  dynamic_only: z.boolean().optional(),
};

export const bridgeForwardingInput = {
  ...bridgeMemberInput,
  vid_filter: vlanId("Exact VLAN ID in the forwarding table").optional(),
  interface_filter: z.string().min(1).optional().describe("Exact interface property"),
  on_interface_filter: z.string().min(1).optional().describe("Exact on-interface property"),
};

/** Match the configured and learned ports separately so a lookup cannot widen its scope. */
export function bridgeMemberFilters(
  a: Omit<z.infer<z.ZodObject<typeof bridgeForwardingInput>>, "print_mode">,
  mdb?: "ports" | "interface",
) {
  const filters: string[] = [];
  if (a.bridge_filter) filters.push(referenceCondition("bridge", a.bridge_filter));
  if (a.interface_filter)
    filters.push(
      mdb ? listCondition(mdb, a.interface_filter) : interfaceCondition(a.interface_filter),
    );
  if (a.on_interface_filter)
    filters.push(
      mdb
        ? listCondition(mdb === "ports" ? "on-ports" : "on-interface", a.on_interface_filter)
        : referenceCondition("on-interface", a.on_interface_filter),
    );
  if (a.vid_filter !== undefined) filters.push(`vid=${quoteValue(a.vid_filter)}`);
  if (a.dynamic_only) filters.push("dynamic=yes");
  if (a.disabled_only) filters.push("disabled=yes");
  return filters;
}

export const addressPrintInput = {
  print_mode: z
    .enum(nativePrintModes)
    .optional()
    .describe("Native layout. Terse is limited to 100 rows and 16 KiB."),
  show_ids: z
    .boolean()
    .optional()
    .describe("Include RouterOS IDs. Defaults to true except in value-list, which omits IDs."),
  exact_address: z
    .string()
    .min(1)
    .optional()
    .describe("Exact address and prefix. Omit address_filter."),
};

export const nativeFlag = z
  .union([z.boolean(), z.enum(["yes", "no"])])
  .optional()
  .describe(
    "Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no.",
  );
/** RouterOS distinguishes a negated flag from equality with no on sparse rows. */
export function pushFlag(filters: string[], field: string, value: z.infer<typeof nativeFlag>) {
  if (value !== undefined)
    filters.push(
      typeof value === "boolean"
        ? new Cmd("").switch(field, value).build().trim()
        : `${field}=${value}`,
    );
}
export const addressFilters = {
  ...addressPrintInput,
  interface_filter: z.string().optional().describe("Exact configured interface name."),
  actual_interface: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Exact effective interface, such as a bridge for an address configured on a member port.",
    ),
  vrf: z.string().min(1).optional().describe("Exact VRF name."),
  address_filter: z.string().optional(),
  disabled_only: z.boolean().default(false),
  dynamic_only: z.boolean().default(false),
  disabled: nativeFlag,
  dynamic: nativeFlag,
  invalid: nativeFlag,
  slave: nativeFlag,
};
export const ipv6AddressFilters = {
  ...addressFilters,
  link_local_only: z.boolean().default(false),
  link_local: nativeFlag,
  global: nativeFlag,
  deprecated: nativeFlag,
  advertise: nativeFlag,
  no_dad: nativeFlag,
  auto_link_local: nativeFlag,
  eui_64: nativeFlag,
};

/** Preserve bare flags and explicit yes/no comparisons in all address print layouts. */
export async function printAddresses(
  menu: "/ip address" | "/ipv6 address",
  a: Partial<z.infer<z.ZodObject<typeof ipv6AddressFilters>>> & { network_filter?: string },
  ctx: ToolContext,
) {
  if (a.exact_address && a.address_filter) return "Error: Choose exact_address or address_filter.";
  if (
    (a.disabled_only && a.disabled !== undefined) ||
    (a.dynamic_only && a.dynamic !== undefined) ||
    (a.link_local_only && a.link_local !== undefined)
  )
    return "Error: Omit the legacy _only switch when using the corresponding flag.";
  const filters: string[] = [];
  const missing = missingAddressFields(menu.replace(" ", "/"), await routerOSVersion(ctx.device));
  const unsupported = missing.find(
    (field) => a[field.replaceAll("-", "_") as keyof typeof a] !== undefined,
  );
  if (unsupported) return `Error: This RouterOS version lacks ${unsupported} on ${menu}.`;
  if (a.interface_filter) filters.push(interfaceCondition(a.interface_filter));
  if (a.actual_interface)
    filters.push(interfaceCondition(a.actual_interface, "=", "actual-interface"));
  if (a.vrf) filters.push(interfaceCondition(a.vrf, "=", "vrf"));
  if (a.exact_address) filters.push(`address=${addressLiteral(a.exact_address)}`);
  if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);
  if (a.network_filter) filters.push(`network=${quoted(a.network_filter)}`);
  for (const key of [
    "disabled",
    "dynamic",
    "invalid",
    "slave",
    "link_local",
    "global",
    "deprecated",
    "advertise",
    "no_dad",
    "auto_link_local",
    "eui_64",
  ] as const) {
    const legacy =
      key === "disabled" || key === "dynamic" || key === "link_local"
        ? a[`${key}_only`]
        : undefined;
    pushFlag(filters, key.replaceAll("_", "-"), legacy ? "yes" : a[key]);
  }
  return printInventory(menu, filters, a, ctx);
}

const dhcpServiceInput = {
  print_mode: addressPrintInput.print_mode,
  show_ids: bridgePrintInput.show_ids,
  interface_filter: z.string().optional().describe("Exact interface name."),
  disabled: nativeFlag,
  invalid: nativeFlag,
};
export const dhcpClientInput = { ...dhcpServiceInput, dynamic: nativeFlag };
export const dhcpRelayInput = {
  ...dhcpServiceInput,
  exact_name: z.string().min(1).optional().describe("Exact name. Omit name_filter."),
  name_filter: z.string().optional().describe("RouterOS name pattern. Omit exact_name."),
};
export const dhcpServerInput = {
  ...dhcpRelayInput,
  dynamic: nativeFlag,
  disabled_only: z.boolean().default(false),
  invalid_only: z.boolean().default(false),
};
const dhcpLabels = {
  "/ip dhcp-client": "DHCP clients",
  "/ip dhcp-server": "DHCP servers",
  "/ip dhcp-relay": "IPv4 DHCP relays",
  "/ipv6 dhcp-client": "DHCPv6 clients",
  "/ipv6 dhcp-server": "DHCPv6 servers",
  "/ipv6 dhcp-relay": "DHCPv6 relays",
};
type ServiceMenu = keyof typeof dhcpLabels;

export async function dhcpPrintFields(
  menu: ServiceMenu,
  version: Awaited<ReturnType<typeof routerOSVersion>>,
  ctx: ToolContext,
) {
  const columns =
    tableQueryFields[menu.replace(" ", "/") as keyof typeof tableQueryFields].split(",");
  if (menu !== "/ip dhcp-relay") columns.unshift("comment");
  // Older releases reject the entire print if even one newer column is absent.
  const supported =
    version?.major === 7 && version.minor < 25
      ? await inspectFieldNames(`${menu} print proplist=`, ctx).catch(() => undefined)
      : undefined;
  const missing = missingAddressFields(menu.replace(" ", "/"), version);
  return columns
    .filter((k) => !missing.includes(k) && (!supported?.has("interface") || supported.has(k)))
    .filter(
      (k) =>
        (k !== "cmr-address" && k !== "dns-none") ||
        (version && (version.major > 7 || (version.major === 7 && version.minor >= 26))),
    )
    .join(",");
}

/** Preserve existing default layouts and keep event scripts and keys off the console. */
export async function printDhcpService(
  menu: ServiceMenu,
  a: Partial<z.infer<z.ZodObject<typeof dhcpServerInput>>> & {
    exact_interface?: string;
    status_filter?: string;
  },
  ctx: ToolContext,
) {
  if ((a.name_filter && a.exact_name) || (a.interface_filter && a.exact_interface))
    return "Error: Choose one exact name or pattern per field.";
  if ((a.disabled_only && a.disabled !== undefined) || (a.invalid_only && a.invalid !== undefined))
    return "Error: Omit disabled_only or invalid_only when using the corresponding flag.";
  const mode = a.print_mode ?? (menu === "/ip dhcp-relay" ? "detail" : undefined);
  const ids = a.show_ids ?? (menu === "/ipv6 dhcp-client" && mode !== "value-list");
  if (mode === "value-list" && ids) return "Error: RouterOS omits IDs in value-list.";
  const filters: string[] = [];
  if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
  if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
  if (a.interface_filter && menu === "/ip dhcp-client")
    filters.push(`interface~${quoted(a.interface_filter)}`);
  else if (a.exact_interface || a.interface_filter)
    filters.push(interfaceCondition(a.exact_interface || a.interface_filter!));
  if (a.status_filter) filters.push(`status=${quoted(dhcpClientWireStatus(a.status_filter))}`);
  for (const key of ["disabled", "invalid", "dynamic"] as const) {
    const value =
      a[key] ??
      ((key === "disabled" && a.disabled_only) || (key === "invalid" && a.invalid_only)
        ? "yes"
        : undefined);
    if (value !== undefined)
      filters.push(
        typeof value === "boolean"
          ? new Cmd("").switch(key, value).build().trim()
          : `${key}=${value}`,
      );
  }
  const where = filters.length ? ` where ${filters.join(" and ")}` : "";
  const version = await routerOSVersion(ctx.device);
  const legacy = version?.major === 6;
  if (menu === "/ip dhcp-client" && a.exact_name && isRouterOS6Or7172(version))
    return "Error: This RouterOS DHCP client has no name. Use exact_interface.";
  if (legacy && (a.print_mode || a.show_ids !== undefined))
    return "Error: Native DHCP layouts require RouterOS 7. Use the default read on RouterOS 6.";
  const fields = await dhcpPrintFields(menu, version, ctx);
  if (mode === "terse") return tersePrint(menu, where, ctx, ids, fields);
  const cmd = new Cmd(`${menu} print`).raw(mode).raw(ids || legacy ? "show-ids" : undefined);
  if (!legacy) cmd.set("proplist", fields);
  cmd.raw(where.trim());
  const output = await executeMikrotikCommand(
    legacy ? legacyPrint(cmd.build(), `.id,${fields}`) : cmd.build(),
    ctx,
  );
  const label = dhcpLabels[menu];
  if (hasConsoleError(output)) return `Error: Failed to list ${label}.`;
  return isEmpty(output)
    ? `No ${label} found${menu === "/ip dhcp-client" || menu === "/ip dhcp-relay" ? "" : " matching the criteria"}.`
    : `${label.toUpperCase()}:\n\n${redactSecrets(output)}`;
}

export const dhcpPrintInput = {
  print_mode: z
    .enum(dhcpPrintModes)
    .optional()
    .describe(
      "Default detail. Active changes columns and keeps waiting rows. Terse shows up to 100 matches and 16 KiB.",
    ),
  show_ids: addressPrintInput.show_ids,
  dynamic: z.boolean().optional(),
  disabled: z.boolean().optional(),
};

type DhcpMenu = "/ip dhcp-server lease" | "/ip dhcp-server network" | "/ipv6 dhcp-server binding";
const leaseFields =
  "address,mac-address,server,host-name,status,dynamic,disabled,expires-after,rate-limit,comment";

/** Keep IPv4 lease projections fixed across native layouts and the RouterOS 6 fallback. */
export async function printDhcp(
  menu: DhcpMenu,
  where: Cmd,
  options: { print_mode?: (typeof dhcpPrintModes)[number]; show_ids?: boolean },
  ctx: ToolContext,
) {
  const mode = options.print_mode ?? "detail";
  const ids = options.show_ids ?? mode !== "value-list";
  if (mode === "value-list" && ids)
    return "Error: RouterOS omits IDs in value-list. Choose brief, detail or terse with show_ids.";
  const legacy = menu !== "/ipv6 dhcp-server binding" && (await isRouterOS6(ctx));
  if (legacy && (mode !== "detail" || !ids))
    return "Error: Native DHCP layouts require RouterOS 7. Use the default read on RouterOS 6.";
  const filter = where.build();
  const clause = filter === "where" ? "" : ` ${filter}`;
  if (mode === "terse") return tersePrint(menu, clause, ctx, ids);
  const lease = menu === "/ip dhcp-server lease";
  const fields =
    mode === "active"
      ? "status,active-address,active-mac-address,active-server,expires-after,last-seen"
      : leaseFields;
  const cmd = new Cmd(`${menu} print`)
    .raw(mode)
    .raw(ids ? "show-ids" : undefined)
    .raw(lease ? "without-paging" : undefined);
  if (lease && !legacy) cmd.set("proplist", fields);
  cmd.raw(clause.trim());
  const read = legacy
    ? legacyPrint(cmd.build(), lease ? `.id,${fields}` : undefined)
    : await printWithRowIds(cmd.build(), ctx);
  const output = await executeMikrotikCommand(read, ctx, { maxMs: 15000 });
  if (hasConsoleError(output)) return "Error: Failed to list DHCP entries.";
  if (menu === "/ipv6 dhcp-server binding")
    return isEmpty(output)
      ? "No DHCPv6 bindings found matching the criteria."
      : `DHCPV6 BINDINGS:\n\n${redactSecrets(output)}`;
  if (isEmpty(output)) return lease ? "No matching leases." : "No matching DHCP networks.";
  return redactSecrets(output);
}

export const routePrintInput = {
  print_mode: z
    .enum(routePrintModes)
    .optional()
    .describe(
      "Native layout. Omit detail and terse flags. Terse is limited to 100 rows and 16 KiB.",
    ),
  exact_dst: z.string().min(1).optional().describe("Exact destination prefix. Omit dst_filter."),
  exact_gateway: z
    .string()
    .min(1)
    .optional()
    .describe("Exact next hop or interface. Omit gateway_filter."),
  distance_filter: z
    .number()
    .int()
    .min(0)
    .max(255)
    .optional()
    .describe("Exact route distance, including 0 for connected routes."),
};

/** Older releases print a flag legend and sometimes headings even for an empty route table. */
export function emptyRoutePrint(output: string) {
  return (
    isEmpty(output) ||
    (/^\s*Flags:/i.test(output) &&
      !/(?:\bdst-address=|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|[\da-f]*:[\da-f]*:)/i.test(output))
  );
}

/** Preserve address IDs by default and keep bounded terse output on the console path. */
export async function printInventory(
  menu: keyof typeof inventoryLabels,
  filters: string[],
  options: {
    print_mode?: (typeof bridgePortPrintModes)[number];
    show_ids?: boolean;
    detail?: boolean;
    terse?: boolean;
  },
  ctx: ToolContext,
) {
  if (options.print_mode && (options.terse || options.detail))
    return "Error: Choose print_mode or the legacy detail and terse flags.";
  const mdb = menu === "/interface bridge mdb";
  const layout =
    options.print_mode ?? (options.terse ? "terse" : options.detail || mdb ? "detail" : undefined);
  const ids = options.show_ids ?? (menu.endsWith(" address") && layout !== "value-list");
  if (layout === "value-list" && ids)
    return "Error: RouterOS omits IDs in value-list. Choose brief, detail or terse with show_ids.";
  if (
    (layout === "stats" || (layout === "value-list" && menu === "/ipv6 route")) &&
    (menu === "/ip route" || menu === "/ipv6 route") &&
    (await isRouterOS6(ctx))
  )
    return `Error: RouterOS 6 lacks ${layout} on ${menu}. Use detail or terse.`;
  const where =
    menu.endsWith(" pool used") && filters.length
      ? whereClause([filters.join(" and ")])
      : whereClause(filters);
  if (layout === "terse") return tersePrint(menu, where, ctx, ids);
  const cmd = new Cmd(`${menu} print`)
    .raw(layout)
    .raw(ids ? "show-ids" : undefined)
    .raw(where.trim());
  const read = await printWithRowIds(cmd.build(), ctx);
  const output = await executeMikrotikCommand(read, ctx);
  const label = inventoryLabels[menu];
  if (hasConsoleError(output)) return `Error: Failed to list ${label}.`;
  // CHR 6 and 7.17 can leave a legend and a column heading after the last row is filtered out.
  const legendOnly =
    (menu.startsWith("/interface bridge ") || menu.startsWith("/interface list")) &&
    /^Flags:[^\r\n]*(?:\r?\n\s*#[^\r\n]*)?$/i.test(output.trim());
  if (mdb && (legendOnly || isEmpty(output))) return "No bridge multicast database entries found.";
  return (
    menu === "/ip route" || menu === "/ipv6 route"
      ? emptyRoutePrint(output)
      : legendOnly || isEmpty(output)
  )
    ? `No ${label} found matching the criteria.`
    : `${label.toUpperCase()}:\n\n${redactSecrets(output)}`;
}

export const terse = z
  .boolean()
  .optional()
  .describe("Return redacted native terse layout for the first 100 matches, capped at 16 KiB.");
export async function tersePrint(
  menu: keyof typeof inventoryLabels | ServiceMenu | DhcpMenu | "/container" | "/system health",
  where: string,
  ctx: ToolContext,
  showIds = false,
  fields?: string,
) {
  // Use the console so REST cannot normalize field names or quoting.
  const columns = fields
    ? ` proplist=${fields}`
    : menu === "/container"
      ? ` proplist=${containerColumns(ctx)}`
      : menu === "/ip dhcp-server lease"
        ? ` proplist=${leaseFields}`
        : "";
  // Pool allocations have IDs in find but neither allocation menu accepts print from=.
  const selection = menu.endsWith(" pool used")
    ? "where .id in [:pick $ids 0 100]"
    : "from=[:pick $ids 0 100]";
  const print = `${menu} print terse without-paging${showIds ? " show-ids" : ""} ${selection}${columns}`;
  const read = await printWithRowIds(print, ctx);
  const cmd = `:do { :local ids [${menu} find${where}]; :if ([:len $ids]>0) do={ ${read} }; :if ([:len $ids]>100) do={:put "# more rows omitted"} }`;
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 });
  if (hasConsoleError(raw)) return "Error: Terse inventory read failed.";
  const clean = redactSecrets(menu === "/container" ? redactContainerText(raw) : raw);
  const bytes = Buffer.from(clean);
  return bytes.length > 16384
    ? `${bytes.subarray(0, 16340).toString()}\n# truncated`
    : clean || "No matching items.";
}
